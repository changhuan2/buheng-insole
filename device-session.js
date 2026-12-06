/* Live BLE control. Uses device-local timing; never times low pressure from heartbeats. */
globalThis.DeviceSession = class DeviceSession {
  constructor({ onCandidate, onChange, onError, canStart }) {
    this.model = new BuhengCore.Pair();
    this.onCandidate = onCandidate;
    this.changed = onChange;
    this.error = onError;
    this.canStart = canStart;
    this.links = {};
    this.pending = new Map();
    this.trace = { L: [], R: [] };
    this.busy = false;
    this.calibration = null;
    this.calibratedThisSession = false;
    this.generation = 0;
    this.message = "等待连接双鞋。";
    for (const side of ["L", "R"])
      this.links[side] = new BuhengBLE(
        BUHENG_CONFIG,
        {
          state: (state, device) => {
            const watching = this.model.watching;
            this.model.link(side, state);
            if (device) this.model.feet[side].name = device.name;
            if (state === "disconnected") {
              this.calibratedThisSession = false;
              this.trace[side] = [];
              for (const [id, x] of this.pending) {
                if (x.side === side) {
                  clearTimeout(x.timer);
                  this.pending.delete(id);
                  x.reject(Error("鞋垫连接断开"));
                }
              }
              if (watching)
                this.stop(
                  "连接断开，自动检测已暂停；已有求助继续按原期限处理。",
                );
            }
            this.changed();
          },
          packet: (p) => this.packet(side, p),
          error: (e) => {
            this.model.feet[side].problem = e.message || "蓝牙操作未完成";
            if (this.model.watching) this.stop("蓝牙数据有误，自动检测暂停。");
            this.error(e.message || "蓝牙操作未完成");
            this.changed();
          },
        },
        navigator.bluetooth,
        { foot: side },
      );
  }
  async connect(side) {
    if (!navigator.bluetooth || !isSecureContext) {
      this.error("请用安卓Chrome或支持网页蓝牙的浏览器，在HTTPS网页连接鞋垫。");
      return;
    }
    await this.links[side].connect();
  }
  disconnect(side) {
    this.links[side].disconnect();
  }
  command(side, type, extra = {}) {
    const p = this.model.feet[side].packet;
    if (p?.v !== 3 || this.model.feet[side].connection !== "connected")
      return Promise.reject(Error("需要已连接且运行V5程序的双鞋。"));
    const id =
      "v5-" +
      Date.now().toString(36) +
      "-" +
      Math.random().toString(36).slice(2, 9);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(Error("设备指令未确认，请检查蓝牙后重试。"));
      }, 8000);
      this.pending.set(id, {
        side,
        device: p.device_id,
        boot: p.boot_id,
        timer,
        resolve,
        reject,
      });
      this.links[side]
        .send({
          v: 3,
          type,
          foot: side,
          device_id: p.device_id,
          boot_id: p.boot_id,
          command_id: id,
          ...extra,
        })
        .catch((e) => {
          clearTimeout(timer);
          this.pending.delete(id);
          reject(e);
        });
    });
  }
  packet(side, p) {
    if (p.type === "ack") {
      const x = this.pending.get(p.command_id);
      if (
        x &&
        x.side === side &&
        x.device === p.device_id &&
        x.boot === p.boot_id
      ) {
        clearTimeout(x.timer);
        this.pending.delete(p.command_id);
        p.accepted
          ? x.resolve(p)
          : x.reject(
              Error(
                p.reason === "stand_loaded_1s"
                  ? "请让两脚重新承重并站稳至少1秒，再开始检测。"
                  : "设备拒绝指令：" + p.reason,
              ),
            );
      }
      return;
    }
    const watching = this.model.watching,
      oldIdentity = this.model.feet[side].identity,
      result = this.model.accept(side, p, Date.now());
    if (
      (oldIdentity && oldIdentity !== this.model.feet[side].identity) ||
      result.fault ||
      result.invalid
    )
      this.calibratedThisSession = false;
    if (result.candidate) {
      this.capture(result.candidate);
      return;
    }
    if (watching && !this.model.watching)
      this.stop(this.model.error || "自动检测已暂停，请检查双鞋。");
    if (result.status && p.v === 3 && p.det.ratio !== null) {
      this.trace[side].push(p.det.ratio);
      this.trace[side] = this.trace[side].slice(-100);
    }
    if (result.legacy) this.message = "检测到旧版固件，请上传左右鞋V5程序。";
    this.changed();
  }
  capture(meta) {
    this.stop("已检测到疑似跌倒，正在等待回应；本次结束后请站稳并重新开始。");
    if (this.canStart()) this.onCandidate(meta);
    else this.error("收到设备候选，但页面当前不在可监测状态，请核实现场情况。");
    this.changed();
  }
  stop(note = "自动检测已暂停。") {
    this.generation++;
    this.busy = false;
    this.calibration = null;
    this.model.stop(note);
    this.message = note;
    for (const side of ["L", "R"])
      if (
        this.model.feet[side].packet?.v === 3 &&
        this.model.feet[side].connection === "connected"
      )
        void this.command(side, "disarm").catch(() => {});
  }
  async calibrate() {
    if (this.busy || this.calibration || !this.canStart()) return;
    if (!["L", "R"].every((s) => this.model.healthy(s, Date.now())))
      throw Error("请先连接两只V5鞋垫并等到数据更新。");
    const generation = ++this.generation;
    this.busy = true;
    this.calibratedThisSession = false;
    this.model.stop();
    this.calibration = {
      at: Date.now(),
      ids: {
        L: this.model.feet.L.packet.det.cal_id,
        R: this.model.feet.R.packet.det.cal_id,
      },
    };
    this.message = "请双脚正常站稳，采集3秒站立基准。";
    this.changed();
    try {
      await Promise.all(["L", "R"].map((s) => this.command(s, "calibrate")));
    } catch (e) {
      if (generation === this.generation) {
        this.calibration = null;
        this.stop("基准采集未能启动，请检查蓝牙。");
        throw e;
      }
    } finally {
      if (generation === this.generation) {
        this.busy = false;
        this.changed();
      }
    }
  }
  async arm() {
    if (this.busy || this.calibration || !this.canStart()) return;
    if (!this.calibratedThisSession || !this.model.ready(Date.now()))
      throw Error("请先完成本次双鞋基准采集，并让两脚正常承重。");
    const generation = ++this.generation;
    this.busy = true;
    this.message = "正在确认双鞋开始检测…";
    this.changed();
    const watch =
      "w" + Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
    try {
      await Promise.all(
        ["L", "R"].map((s) => this.command(s, "arm", { watch })),
      );
      if (generation !== this.generation) return;
      const result = this.model.enable(watch, Date.now());
      this.message = "自动检测中：左H1～H4，右H2～H4；右H1不参与。";
      if (result?.candidate) this.capture(result.candidate);
    } catch (e) {
      if (generation === this.generation) {
        this.stop("未能确认双鞋同时开始检测，请站稳后重试。");
        throw e;
      }
    } finally {
      if (generation === this.generation) {
        this.busy = false;
        this.changed();
      }
    }
  }
  tick(now) {
    if (this.model.age(now)) this.stop(this.model.error);
    if (this.calibration) {
      const done = ["L", "R"].every(
        (s) =>
          this.model.healthy(s, now) &&
          this.model.feet[s].packet.det.cal_id > this.calibration.ids[s] &&
          this.model.feet[s].packet.det.base !== null,
      );
      const failed =
        now - this.calibration.at > 3000 &&
        ["L", "R"].some(
          (s) => this.model.feet[s].packet?.det?.reason === "baseline_unstable",
        );
      if (done) {
        this.calibration = null;
        this.calibratedThisSession = true;
        this.message = "双鞋基准已采集。请再站稳1秒，然后开始自动检测。";
      } else if (failed || now - this.calibration.at > 15000) {
        this.calibration = null;
        this.message = "站立基准未通过：请稳定施压或正常站稳，再重新采集。";
      }
    }
  }
  render(mode, blocked) {
    const $ = (id) => document.getElementById(id),
      now = Date.now(),
      real = mode === "device";
    for (const side of ["L", "R"]) {
      const f = this.model.feet[side],
        p = f.packet,
        d = p?.v === 3 ? p.det : null,
        live = this.model.fresh(side, now);
      $("device-name-" + side).textContent =
        f.name || p?.device_id || "尚未连接";
      $("link-state-" + side).textContent =
        f.connection === "connecting"
          ? "正在连接"
          : f.connection !== "connected"
            ? "未连接"
            : p?.v === 2
              ? "固件需更新"
              : !live
                ? "等待/过期"
                : f.problem
                  ? "数据需检查"
                  : d?.phase === "calibrating"
                    ? "正在采集"
                    : d?.phase === "armed"
                      ? "检测中"
                      : d?.phase === "latched"
                        ? "已触发"
                        : "已连接";
      $("link-state-" + side).className =
        "pill " + (live && !f.problem ? "green" : "amber");
      $("connect-" + side).disabled = !real || f.connection !== "disconnected";
      $("disconnect-" + side).disabled = f.connection === "disconnected";
      const values = p?.v === 3 && live ? p.filtered : null;
      for (const i of BuhengCore.indices(side))
        $("f-" + side + "-" + i).textContent = values
          ? Math.round(values[i])
          : "—";
      $("ratio-" + side).textContent =
        live && d?.ratio !== null && d?.ratio !== undefined
          ? d.ratio.toFixed(3)
          : "—";
      $("low-" + side).textContent =
        "连续减载：" + (live && d ? (d.low_ms / 1000).toFixed(2) + "秒" : "—");
      $("base-" + side).textContent =
        "站立基准：" +
        (d?.base !== null && d?.base !== undefined
          ? d.base.toFixed(1) + " ADC和"
          : "尚未采集");
      const valuesForChart = live ? this.trace[side] : [];
      const pts = valuesForChart
        .map(
          (r, i) =>
            ((i / Math.max(1, valuesForChart.length - 1)) * 360).toFixed(1) +
            "," +
            (80 - (Math.min(1.6, r) / 1.6) * 78).toFixed(1),
        )
        .join(" ");
      $("trace-" + side).setAttribute("points", pts);
      $("device-info-" + side).textContent =
        f.problem ||
        (!live && f.connection === "connected"
          ? "数据未更新，不能开始检测。"
          : side === "R"
            ? "H1固定排除。H2小趾、H3中足外侧、H4脚跟参与检测。"
            : "H1拇趾、H2小趾、H3中足外侧、H4脚跟参与检测。");
    }
    const connected = ["L", "R"].filter((s) =>
      this.model.healthy(s, now),
    ).length;
    $("monitor-title").textContent = !real
      ? "当前为功能演示，设备检测暂停"
      : this.model.watching
        ? "七路压力自动检测中"
        : this.calibration
          ? "正在采集站立基准"
          : connected === 2
            ? "双鞋已就绪，等待开始检测"
            : "等待连接两只V5鞋垫（" + connected + "/2）";
    $("monitor-message").textContent = this.message;
    $("calibrate").disabled =
      !real ||
      blocked ||
      this.busy ||
      !!this.calibration ||
      this.model.watching ||
      connected !== 2;
    $("arm").disabled =
      !real ||
      blocked ||
      this.busy ||
      !!this.calibration ||
      this.model.watching ||
      !this.calibratedThisSession ||
      !this.model.ready(now);
    $("stop").disabled =
      !this.model.watching && !this.busy && !this.calibration;
  }
};
