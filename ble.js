(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory;
  else root.BuhengBLE = factory(root.BuhengCore);
})(typeof globalThis !== "undefined" ? globalThis : this, function (Core) {
  "use strict";
  class BLELink {
    constructor(config, handlers, bluetooth, options = {}) {
      this.c = { ...config, ...options };
      if (options.foot) this.c.namePrefix = "BH-" + options.foot + "-";
      this.h = handlers;
      this.bluetooth = bluetooth;
      this.generation = 0;
      this.device = null;
      this.characteristics = [];
      this.queue = Promise.resolve();
      this.activeDecoder = null;
      this.lastStatus = null;
    }
    async connect() {
      const token = ++this.generation;
      this.lastStatus = null;
      this.h.state("connecting");
      try {
        // This must remain the first awaited call, directly inside the click gesture.
        const filter = { services: [this.c.service] };
        if (this.c.namePrefix) filter.namePrefix = this.c.namePrefix;
        const device = await this.bluetooth.requestDevice({
          filters: [filter],
        });
        if (token !== this.generation) return;
        this.device = device;
        this.onDisconnect = () => {
          if (this.device === device) {
            ++this.generation;
            this.device = null;
            this.cleanup();
            this.h.state("disconnected");
          }
        };
        device.addEventListener("gattserverdisconnected", this.onDisconnect);
        const server = await device.gatt.connect();
        if (token !== this.generation) {
          if (device.gatt.connected) device.gatt.disconnect();
          return;
        }
        const service = await server.getPrimaryService(this.c.service);
        const status = await service.getCharacteristic(this.c.status),
          events = await service.getCharacteristic(this.c.event);
        this.tx = await service.getCharacteristic(this.c.command);
        if (token !== this.generation) {
          if (device.gatt.connected) device.gatt.disconnect();
          return;
        }
        for (const characteristic of [status, events]) {
          const decoder = new Core.Decoder(
            (p) => {
              if (token !== this.generation) return;
              if (p.type === "status") this.lastStatus = p;
              this.h.packet(p);
            },
            (err) => this.h.error(err),
          );
          const handler = (e) => {
            if (token === this.generation) decoder.push(e.target.value);
          };
          characteristic.addEventListener(
            "characteristicvaluechanged",
            handler,
          );
          this.characteristics.push({ characteristic, handler, decoder });
          await characteristic.startNotifications();
        }
        if (token !== this.generation) return;
        this.h.state("connected", { name: device.name || "鞋垫设备" });
        // Separate read decoder: notifications may be interleaved with snapshot reads.
        const initial = new Core.Decoder(
          (p) => {
            if (token === this.generation) {
              if (p.type === "status") this.lastStatus = p;
              this.h.packet(p);
            }
          },
          (err) => this.h.error(err),
        );
        initial.snapshot(await status.readValue());
        if (events.properties.read) {
          try {
            const value = await events.readValue();
            if (value.byteLength) initial.snapshot(value);
          } catch (err) {
            this.h.error(new Error("未读取到设备最近事件，实时接收仍可继续"));
          }
        }
        if (
          token === this.generation &&
          this.c.foot &&
          [2, 3].includes(this.lastStatus?.v)
        ) {
          const p = this.lastStatus;
          await this.send({
            v: p.v,
            type: "ready",
            foot: this.c.foot,
            device_id: p.device_id,
            boot_id: p.boot_id,
            command_id: "ready-" + Date.now().toString(36),
          });
        }
      } catch (error) {
        if (token === this.generation) {
          this.disconnect();
          this.h.error(error);
        }
      }
    }
    cleanup() {
      for (const item of this.characteristics)
        item.characteristic.removeEventListener(
          "characteristicvaluechanged",
          item.handler,
        );
      this.characteristics = [];
      this.tx = null;
    }
    disconnect() {
      ++this.generation;
      const device = this.device;
      this.device = null;
      if (device) {
        device.removeEventListener("gattserverdisconnected", this.onDisconnect);
        if (device.gatt.connected) device.gatt.disconnect();
      }
      this.cleanup();
      this.h.state("disconnected");
    }
    send(command) {
      const token = this.generation;
      const operation = async () => {
        if (
          !this.device ||
          !this.device.gatt.connected ||
          !this.tx ||
          token !== this.generation
        )
          throw new Error("蓝牙连接已断开");
        const payload = new TextEncoder().encode(
          JSON.stringify(command) + "\n",
        );
        if (payload.length > 512) throw new Error("反馈数据过长");
        for (let i = 0; i < payload.length; i += this.c.writeChunkBytes) {
          if (token !== this.generation || !this.tx)
            throw new Error("发送期间蓝牙连接已改变");
          const chunk = payload.slice(i, i + this.c.writeChunkBytes);
          if (this.tx.writeValueWithResponse)
            await this.tx.writeValueWithResponse(chunk);
          else await this.tx.writeValue(chunk);
        }
      };
      const next = this.queue.then(operation);
      this.queue = next.catch(() => {});
      return next;
    }
  }
  return BLELink;
});
