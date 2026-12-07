(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.BuhengCore = factory();
})(globalThis, function () {
  "use strict";
  const integer = (v) => Number.isSafeInteger(v) && v >= 0;
  const text = (v, n = 48) =>
    typeof v === "string" && v.length > 0 && v.length <= n;
  const finite = (v) => typeof v === "number" && Number.isFinite(v);
  const phases = ["idle", "calibrating", "ready", "armed", "latched"];
  const indices = (s) => (s === "L" ? [0, 1, 2, 3] : [1, 2, 3]);
  function expandWire(p){
    if(Array.isArray(p)&&p[0]==='S3'){
      const keys=['mask','phase','base','ratio','low_ms','event','at','cal_id','watch','ok','reason'];
      if(p.length!==9||!Array.isArray(p[8])||p[8].length!==keys.length)throw Error('设备数据结构不完整');
      return {v:3,type:'status',foot:p[1],device_id:p[2],boot_id:p[3],uptime_ms:p[4],seq:p[5],adc:p[6],filtered:p[7],det:Object.fromEntries(keys.map((k,i)=>[k,p[8][i]]))};
    }
    return p;
  }
  function validate(p) {
    if (
      !p ||
      ![2, 3].includes(p.v) ||
      !["L", "R"].includes(p.foot) ||
      !text(p.device_id) ||
      !text(p.boot_id) ||
      !integer(p.uptime_ms)
    )
      return false;
    if (p.v === 2) return p.type === "status" && integer(p.seq); // Diagnosis only: NEVER usable for timing.
    if (p.type === "ack")
      return (
        text(p.command_id) &&
        typeof p.accepted === "boolean" &&
        text(p.reason, 48)
      );
    if (
      p.type !== "status" ||
      !integer(p.seq) ||
      !Array.isArray(p.adc) ||
      p.adc.length !== 4 ||
      !Array.isArray(p.filtered) ||
      p.filtered.length !== 4
    )
      return false;
    if (
      !indices(p.foot).every(
        (i) =>
          finite(p.adc[i]) &&
          p.adc[i] >= 0 &&
          p.adc[i] <= 4095 &&
          finite(p.filtered[i]) &&
          p.filtered[i] >= 0 &&
          p.filtered[i] <= 4095,
      )
    )
      return false;
    const d = p.det;
    return (
      !!d &&
      d.mask === (p.foot === "L" ? 15 : 14) &&
      phases.includes(d.phase) &&
      (d.base === null || (finite(d.base) && d.base >= 300)) &&
      (d.ratio === null || (finite(d.ratio) && d.ratio >= 0)) &&
      integer(d.low_ms) &&
      integer(d.event) &&
      (d.at === null || (integer(d.at) && d.at <= p.uptime_ms)) &&
      integer(d.cal_id) &&
      typeof d.watch === "string" &&
      d.watch.length <= 24 &&
      typeof d.ok === "boolean" &&
      text(d.reason)
    );
  }
  class Decoder {
    constructor(onPacket, onError) {
      this.packet = onPacket;
      this.error = onError;
      this.bytes = [];
      this.discard = false;
    }
    parse(bytes) {
      try {
        const p = expandWire(JSON.parse(
          new TextDecoder("utf-8", { fatal: true }).decode(bytes),
        ));
        if (!validate(p))
          throw Error("固件协议或检测通道不匹配；右脚必须排除H1。");
        this.packet(p);
      } catch (e) {
        this.error(e);
      }
    }
    push(input) {
      const a =
        input instanceof DataView
          ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
          : new Uint8Array(input);
      for (const b of a) {
        if (this.discard) {
          if (b === 10) this.discard = false;
          continue;
        }
        if (b === 10) {
          if (this.bytes.length) this.parse(new Uint8Array(this.bytes));
          this.bytes = [];
        } else {
          this.bytes.push(b);
          if (this.bytes.length > 1024) {
            this.bytes = [];
            this.discard = true;
            this.error(Error("蓝牙帧过长"));
          }
        }
      }
    }
    snapshot(value) {
      this.parse(
        value instanceof DataView
          ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
          : value,
      );
    }
  }
  class Pair {
    constructor() {
      this.feet = { L: this.empty(), R: this.empty() };
      this.watch = "";
      this.watching = false;
      this.seen = new Set();
      this.error = "";
    }
    empty() {
      return {
        connection: "disconnected",
        packet: null,
        at: null,
        seq: -1,
        identity: null,
        retired: [],
        problem: "",
      };
    }
    link(side, state) {
      const f = this.feet[side];
      if (state === "disconnected") {
        Object.assign(f, this.empty());
        this.watching = false;
        this.error = "鞋垫连接已断开，检测暂停；已有求助不会被取消。";
      } else f.connection = state;
    }
    fresh(side, now) {
      const f = this.feet[side];
      return (
        f.connection === "connected" && f.at !== null && now - f.at <= 3000
      );
    }
    healthy(side, now) {
      const f = this.feet[side],
        p = f.packet;
      return this.fresh(side, now) && p?.v === 3 && !f.problem && p.det.ok;
    }
    ready(now) {
      return ["L", "R"].every(
        (s) =>
          this.healthy(s, now) &&
          this.feet[s].packet.det.phase === "ready" &&
          this.feet[s].packet.det.ratio >= 0.5,
      );
    }
    stop(reason = "") {
      this.watching = false;
      this.watch = "";
      if (reason) this.error = reason;
    }
    accept(side, p, now = Date.now()) {
      const f = this.feet[side];
      if (!validate(p) || side !== p.foot) return { invalid: true };
      if (p.type === "ack") return { ack: p };
      if (this.feet[side === "L" ? "R" : "L"].packet?.device_id === p.device_id)
        return { invalid: true };
      const identity = p.device_id + ":" + p.boot_id;
      if (f.retired.includes(identity)) return { ignored: true };
      if (f.identity !== identity) {
        if (f.identity) {
          f.retired.push(f.identity);
          f.retired = f.retired.slice(-8);
          this.stop("鞋垫已重启，请重新采集站立基准并开始检测。");
        }
        f.identity = identity;
        f.seq = -1;
      }
      if (p.seq <= f.seq) return { duplicate: true };
      f.seq = p.seq;
      f.packet = p;
      f.at = now;
      f.problem = "";
      if (p.v === 2) {
        f.problem = "旧固件：只能查看连接，请上传V5程序";
        this.stop(f.problem);
        return { legacy: true };
      }
      const d = p.det;
      if (d.base !== null && d.ratio !== null) {
        const ratio =
          indices(side).reduce((sum, i) => sum + p.filtered[i], 0) / d.base;
        if (Math.abs(ratio - d.ratio) > 0.002) {
          f.problem = "检测比值与七路通道不一致";
          this.stop(f.problem);
          return { invalid: true };
        }
      }
      if (!d.ok) {
        f.problem = "参与检测的传感器或采样需检查";
        this.stop(f.problem);
        return { fault: true };
      }
      return this.candidate(now) || { status: true };
    }
    candidate(now) {
      if (!this.watching) return null;
      for (const side of ["L", "R"]) {
        const p = this.feet[side].packet,
          d = p?.det;
        if (
          !this.healthy(side, now) ||
          !d ||
          d.phase !== "latched" ||
          d.watch !== this.watch ||
          d.at === null
        )
          continue;
        const both = ["L", "R"].every(
          (s) =>
            this.healthy(s, now) &&
            this.feet[s].packet.det.watch === this.watch,
        );
        if (!both) continue;
        const key = p.device_id + ":" + p.boot_id + ":" + d.event;
        if (this.seen.has(key)) continue;
        if (p.uptime_ms - d.at > 5000) {
          this.stop("收到延迟过大的检测结果，请核实设备和数据链路。");
          return { delayed: true };
        }
        this.seen.add(key);
        if (this.seen.size > 100)
          this.seen.delete(this.seen.values().next().value);
        const candidate = {
          key,
          foot: side,
          device: p.device_id,
          boot: p.boot_id,
          event: d.event,
          deviceAt: d.at,
          ratio: d.ratio,
          mask: d.mask,
          lowMs: d.low_ms,
        };
        this.stop();
        return { candidate };
      }
      return null;
    }
    age(now) {
      if (this.watching && !["L", "R"].every((s) => this.healthy(s, now))) {
        this.stop("蓝牙数据过期，检测暂停；不会把断连当成跌倒或安全恢复。");
        return true;
      }
      return false;
    }
    enable(watch, now) {
      if (!["L", "R"].every((s) => this.healthy(s, now)))
        throw Error("需要两只鞋均连接且数据新鲜");
      this.watch = watch;
      this.watching = true;
      this.error = "";
      return this.candidate(now);
    }
  }
  return { validate, Decoder, Pair, indices };
});
