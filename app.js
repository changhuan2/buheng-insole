(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  // Device candidates and demo records have separate, explicit sources.
  let mode = "device",
    session;
  const memory = new Map();
  let storage,
    storageAvailable = true;
  try {
    storage = window.localStorage;
  } catch {
    storageAvailable = false;
    storage = {
      getItem: (k) => memory.get(k) || null,
      setItem: (k, v) => memory.set(k, v),
    };
  }
  const store = new LocalHelp.Store({
    storage,
    id: () =>
      crypto.randomUUID?.() ||
      Date.now().toString(36) + "-" + Math.random().toString(36).slice(2),
  });
  if (!storageAvailable) store.persistent = false;
  let title = "长者",
    toastTimer,
    audio = null,
    shownAlert = null,
    historyKey = "",
    lastTick = Date.now();
  try {
    const saved = JSON.parse(storage.getItem("buheng-v4-name"));
    if (typeof saved === "string") title = saved.trim().slice(0, 20) || "长者";
  } catch {}
  function toast(text) {
    $("toast").textContent = text;
    $("toast").hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => ($("toast").hidden = true), 4200);
  }
  const date = (t) =>
    new Date(t).toLocaleString("zh-CN", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
  function node(tag, text, cls) {
    const el = document.createElement(tag);
    if (text !== undefined) el.textContent = text;
    if (cls) el.className = cls;
    return el;
  }
  function close(dialog) {
    if (dialog.open) dialog.close();
  }
  function beep() {
    if (!$("sound").checked || !audio) return;
    try {
      const start = audio.currentTime;
      for (let i = 0; i < 3; i++) {
        const osc = audio.createOscillator(),
          gain = audio.createGain();
        osc.connect(gain);
        gain.connect(audio.destination);
        osc.frequency.value = i === 1 ? 740 : 620;
        gain.gain.setValueAtTime(0.06, start + i * 0.35);
        gain.gain.exponentialRampToValueAtTime(0.001, start + i * 0.35 + 0.22);
        osc.start(start + i * 0.35);
        osc.stop(start + i * 0.35 + 0.24);
      }
    } catch {}
  }
  async function sound() {
    if (!$("sound").checked) return;
    try {
      if (!audio)
        audio = new (window.AudioContext || window.webkitAudioContext)();
      await audio.resume();
    } catch {
      $("sound").checked = false;
      toast("此浏览器无法播放提醒声，网页弹窗仍可使用。");
    }
  }
  function latest() {
    return store.rows[0] || null;
  }
  function pending() {
    return store.rows.find((r) => r.phase === "alert") || null;
  }
  function titleFor(r) {
    return {
      confirming: "等待长者回应",
      cancelled: "长者选择不需要帮助",
      alert:
        r.reason === "help_requested"
          ? "长者选择需要帮助"
          : "10 秒未回应，请联系核实",
      resolved: "已核实并处理",
    }[r.phase];
  }
  function renderHistory() {
    const key = JSON.stringify(store.rows);
    if (key === historyKey) return;
    historyKey = key;
    const list = $("history-list");
    list.replaceChildren();
    if (!store.rows.length) {
      const empty = node("div", undefined, "empty");
      empty.append(
        node("strong", "还没有本机事件记录"),
        node("p", "设备自动候选、主动求助与模拟演示会分别标记。"),
      );
      list.append(empty);
      return;
    }
    for (const r of store.rows) {
      const item = node("article", undefined, "event " + r.phase),
        body = node("div"),
        meta = node("div");
      body.append(
        node(
          "span",
          r.source === "device"
            ? "设备自动候选"
            : r.source === "manual"
              ? "主动求助（本机）"
              : "模拟演示（非设备检测）",
          "pill " +
            (r.phase === "alert"
              ? "red"
              : r.phase === "confirming"
                ? "amber"
                : "green"),
        ),
        node("h3", titleFor(r)),
      );
      let detail =
        r.phase === "confirming"
          ? "10 秒确认窗口正在进行。"
          : r.phase === "cancelled"
            ? "在期限内选择不需要帮助，本次不产生求助提醒。"
            : r.phase === "resolved"
              ? "监护人已记录核实与处理完成。"
              : r.ackAt !== null
                ? "已确认收到，等待核实处理。"
                : "网页提醒已显示，等待监护人确认。";
      body.append(node("p", detail));
      if (r.source === "device")
        body.append(
          node(
            "p",
            (r.meta.foot === "R" ? "右脚H2～H4" : "左脚H1～H4") +
              "触发；连续减载 " +
              ((r.meta.lowMs || 0) / 1000).toFixed(2) +
              " 秒；右H1始终排除。",
          ),
        );
      if (r.alertedAt !== null)
        body.append(
          node(
            "p",
            "求助原因：" +
              (r.reason === "help_requested"
                ? "选择需要帮助或体验一键求助"
                : "10 秒未回应"),
          ),
        );
      const timeline = [];
      if (r.respondedAt !== null)
        timeline.push("长者回应 " + date(r.respondedAt));
      if (r.alertedAt !== null) timeline.push("求助产生 " + date(r.alertedAt));
      if (r.ackAt !== null) timeline.push("确认收到 " + date(r.ackAt));
      if (r.resolvedAt !== null)
        timeline.push("处理完成 " + date(r.resolvedAt));
      if (r.lateResponse)
        timeline.push(
          r.lateResponse === "safe"
            ? "超时后补充不需要帮助；已有提醒保留"
            : "超时后补充需要帮助",
        );
      if (timeline.length)
        body.append(node("div", timeline.join(" · "), "event-timeline"));
      meta.append(node("time", date(r.createdAt)));
      item.append(body, meta);
      list.append(item);
    }
  }
  function openAlert(r) {
    if (!r) return;
    close($("confirm-dialog"));
    $("alert-source").textContent =
      r.source === "demo"
        ? "模拟演示 · 监护人提醒"
        : r.source === "device"
          ? "设备候选 · 监护人提醒"
          : "主动求助 · 监护人提醒";
    $("alert-note").textContent = "确认看到后仍需核实，消息只在本机页面显示。";
    $("alert-description").textContent =
      r.reason === "help_requested"
        ? title + "选择了“需要帮助”，请及时联系并核实情况。"
        : title + "在疑似跌倒提醒后 10 秒未回应，请及时联系并核实情况。";
    $("alert-time").textContent = "求助时间：" + date(r.alertedAt);
    $("alert-ack").textContent =
      r.ackAt !== null ? "已确认收到，返回页面" : "我已看到，正在联系";
    if (!$("alert-dialog").open) $("alert-dialog").showModal();
    shownAlert = r.id;
  }
  function render() {
    const r = latest(),
      a = store.active(),
      alert = pending(),
      confirm = a?.phase === "confirming" ? a : null;
    $("storage-warning").hidden = store.persistent;
    $("elder-name").textContent = title;
    $("start-demo").disabled =
      !!a ||
      !!session?.busy ||
      !!session?.calibration ||
      !!session?.model.watching;
    $("direct-help").disabled = !!a;
    $("mode").disabled = !!a;
    $("mode-badge").textContent =
      mode === "device" ? "七路设备自动检测" : "功能演示（模拟）";
    $("start-demo").textContent =
      mode === "demo"
        ? "模拟疑似跌倒"
        : session?.model.watching
          ? "自动检测中"
          : session?.calibratedThisSession && session?.model.ready(Date.now())
            ? "开始自动检测"
            : "连接并准备检测";
    $("direct-help").textContent =
      mode === "device" ? "一键求助" : "体验一键求助（模拟）";
    $("scope-line").textContent =
      mode === "device"
        ? "右脚H1已排除 · 只在本机网页提醒 · 请保持页面前台"
        : "模拟模式 · 不把模拟事件当作设备检测结果";
    for (let i = 1; i <= 3; i++)
      $("stage-" + i).classList.toggle(
        "current",
        !!r && i === (r.phase === "confirming" ? 2 : 3),
      );
    $("elder-pill").textContent = !r
      ? mode === "device"
        ? "等待检测"
        : "等待演示"
      : {
          confirming: "等待回应",
          cancelled: "已回应",
          alert: "已生成求助",
          resolved: "本次已结束",
        }[r.phase];
    $("elder-pill").className =
      "pill " +
      (r?.phase === "confirming"
        ? "amber"
        : r?.phase === "alert"
          ? "red"
          : "green");
    $("elder-symbol").textContent =
      r?.phase === "confirming" ? "?" : r?.phase === "alert" ? "!" : "✓";
    $("elder-title").textContent = !r
      ? mode === "device"
        ? "请连接双鞋并准备检测"
        : "开始一次功能演示"
      : r.phase === "confirming"
        ? "请在弹窗中选择是否需要帮助"
        : r.phase === "cancelled"
          ? "已选择不需要帮助"
          : r.phase === "resolved"
            ? "本次求助已经核实处理"
            : "求助提醒已在本页生成";
    $("elder-message").textContent = !r
      ? mode === "device"
        ? "连接左右鞋，正常站稳采集基准，再开始自动检测。"
        : "点击“模拟疑似跌倒”，体验10秒确认；演示不会冒充设备结果。"
      : r.phase === "confirming"
        ? "如果需要帮助，请立即选择；不需要帮助可取消本次求助。"
        : r.phase === "cancelled"
          ? "本次确认已结束，没有生成求助提醒。可以再次开始演示。"
          : r.phase === "resolved"
            ? "本次过程已保存在下方记录中。实际检测请站稳后重新开始。"
            : "请查看右侧或下方的监护人提醒区。本机网页提醒没有发送到另一部手机。";
    $("inline-countdown").hidden = !confirm;
    if (confirm) {
      $("confirm-source").textContent =
        confirm.source === "device"
          ? "设备检测 · 疑似跌倒"
          : "模拟演示 · 疑似跌倒";
      $("confirm-note").textContent =
        confirm.source === "device"
          ? "压力变化是疑似候选，请据实选择；右H1未计入。"
          : "此事件为模拟演示，不是设备检测结果。";
      const seconds = Math.max(
        0,
        Math.ceil((confirm.deadlineAt - Date.now()) / 1000),
      );
      $("seconds").textContent = String(seconds);
      $("inline-seconds").textContent = String(seconds);
      close($("alert-dialog"));
      if (!$("confirm-dialog").open) $("confirm-dialog").showModal();
    } else close($("confirm-dialog"));
    $("guardian-panel").classList.toggle("alerting", !!alert);
    $("guardian-pill").textContent = alert
      ? alert.ackAt !== null
        ? "正在核实"
        : "待回应"
      : r?.phase === "confirming"
        ? "等待确认"
        : r?.phase === "cancelled"
          ? "无需求助"
          : r?.phase === "resolved"
            ? "已处理"
            : "暂无求助";
    $("guardian-pill").className = "pill " + (alert ? "red" : "green");
    $("guardian-title").textContent = alert
      ? alert.reason === "help_requested"
        ? "长者需要帮助"
        : "10 秒未回应，请联系核实"
      : r?.phase === "confirming"
        ? "等待长者选择"
        : r?.phase === "cancelled"
          ? "本次不需要帮助"
          : r?.phase === "resolved"
            ? "本次已核实并处理"
            : "等待家人的回应";
    $("guardian-message").textContent = alert
      ? alert.ackAt !== null
        ? "您已确认看到提醒。请核实长者情况，处理后再记录完成。"
        : "请及时联系长者或身边人员，核实当前情况。"
      : r?.phase === "confirming"
        ? "长者尚在确认窗口内。选择需要帮助或到时未回应后，才会生成求助。"
        : r?.phase === "cancelled"
          ? "长者在 10 秒内选择了“不需要帮助”，本次确认结束。"
          : r?.phase === "resolved"
            ? "处理时间及回应过程已保存到本机记录，来源已分别标记。"
            : "产生求助后，这里会显示提醒原因、时间和处理状态，并弹出网页提醒。";
    $("guardian-time").textContent = alert
      ? "求助时间：" + date(alert.alertedAt)
      : "";
    $("guardian-actions").hidden = !alert;
    $("ack").hidden = !alert || alert.ackAt !== null;
    $("resolve").hidden = !alert || alert.ackAt === null;
    $("stat-total").textContent = String(store.rows.length);
    $("stat-pending").textContent = String(
      store.rows.filter((r) => r.phase === "alert").length,
    );
    $("stat-cancelled").textContent = String(
      store.rows.filter((r) => r.phase === "cancelled").length,
    );
    $("stat-resolved").textContent = String(
      store.rows.filter((r) => r.phase === "resolved").length,
    );
    if (alert && alert.ackAt === null && shownAlert !== alert.id) {
      openAlert(alert);
      beep();
    } else if (!alert) close($("alert-dialog"));
    renderHistory();
    session?.render(mode, !!a);
  }
  function act(action) {
    const r = store.active();
    if (!r) return;
    store.act(r.id, action);
    if (action === "ack" || action === "resolve") close($("alert-dialog"));
    render();
  }
  function start(immediate) {
    void sound();
    if (mode === "device" && !immediate) {
      if (session.calibratedThisSession && session.model.ready(Date.now()))
        void session.arm().catch((e) => toast(e.message));
      else $("devices").scrollIntoView({ behavior: "smooth" });
      return;
    }
    if (mode === "device") session.stop("已主动求助，自动检测暂停。");
    const result =
      mode === "demo"
        ? store.start(immediate)
        : store.startSource("manual", {}, true);
    if (result.blocked) {
      toast("请先回应或核实处理当前求助。");
      return;
    }
    $("resume-note").hidden = true;
    render();
  }
  $("start-demo").onclick = () => start(false);
  $("direct-help").onclick = () => start(true);
  $("yes").onclick = () => act("help");
  $("no").onclick = () => act("safe");
  $("ack").onclick = () => act("ack");
  $("resolve").onclick = () => act("resolve");
  $("show-alert").onclick = () => openAlert(pending());
  $("alert-ack").onclick = () => act("ack");
  $("alert-later").onclick = () => close($("alert-dialog"));
  $("confirm-dialog").addEventListener("cancel", (e) => e.preventDefault());
  $("sound").onchange = async () => {
    await sound();
    if ($("sound").checked) beep();
  };
  $("profile-form").onsubmit = (e) => {
    e.preventDefault();
    title = $("name").value.trim().slice(0, 20) || "长者";
    try {
      storage.setItem("buheng-v4-name", JSON.stringify(title));
    } catch {
      toast("称呼仅能在本次页面中保留。");
    }
    render();
    toast("称呼已更新，仅保存在本机。");
  };
  $("export").onclick = () => {
    const data = {
      version: 5,
      source: "device_and_demo_separate",
      notice:
        "设备候选不是跌倒真值；模拟事件单独标记。所有记录只在本机，不代表远程送达。右H1固定排除。",
      exportedAt: new Date().toISOString(),
      records: store.rows,
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], {
        type: "application/json;charset=utf-8",
      }),
      url = URL.createObjectURL(blob),
      a = document.createElement("a");
    a.href = url;
    a.download = "步衡_设备与演示记录_V5.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  window.addEventListener("storage", (e) => {
    if (e.key === LocalHelp.KEY) {
      store.tick();
      render();
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && session)
      session.stop("网页已进入后台，自动检测暂停。已有求助继续保留原期限。");
    if (!document.hidden) {
      if (store.active()) $("resume-note").hidden = false;
      store.tick();
      lastTick = Date.now();
      render();
    }
  });
  const resumed = store.rows.some(
    (r) => r.phase === "confirming" && Date.now() >= r.deadlineAt,
  );
  if (resumed) $("resume-note").hidden = false;
  session = new DeviceSession({
    onCandidate(metadata) {
      const result = store.startSource("device", metadata);
      if (!result.blocked) {
        $("resume-note").hidden = true;
        render();
      }
    },
    onChange: render,
    onError: toast,
    canStart: () => mode === "device" && !document.hidden && !store.active(),
  });
  for (const side of ["L", "R"]) {
    $("connect-" + side).onclick = () => session.connect(side);
    $("disconnect-" + side).onclick = () => session.disconnect(side);
  }
  $("calibrate").onclick = () =>
    session.calibrate().catch((e) => toast(e.message));
  $("arm").onclick = () => session.arm().catch((e) => toast(e.message));
  $("stop").onclick = () => {
    session.stop("已暂停检测。请站稳后再开始。");
    render();
  };
  $("mode").onchange = () => {
    session.stop("模式已切换，设备自动检测暂停。");
    mode = $("mode").value;
    render();
  };
  window.addEventListener("pagehide", () => {
    session.model.stop();
    for (const side of ["L", "R"]) session.disconnect(side);
  });
  store.tick();
  render();
  setInterval(() => {
    const now = Date.now();
    if (now - lastTick > 2000 && store.active())
      $("resume-note").hidden = false;
    lastTick = now;
    session.tick(now);
    store.tick();
    render();
  }, 200);
})();
