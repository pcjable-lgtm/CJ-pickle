/* AI 비서실 웹 — 로그인 게이트 + 비서실 지시 + 에이전트 채팅방
 *
 * 비밀값은 여기에 두지 않습니다. 공개 값(GOOGLE_CLIENT_ID, RELAY_BASE_URL)만
 * config.js에서 읽습니다. 세션 토큰은 이 탭의 sessionStorage에만 보관합니다.
 */
(function () {
  "use strict";

  var CFG = window.AI_OFFICE_CONFIG || {};
  var BASE_URL = String(CFG.RELAY_BASE_URL || "").replace(/\/+$/, "");
  var CLIENT_ID = String(CFG.GOOGLE_CLIENT_ID || "");
  var ORDER_POLL_MS = Number(CFG.ORDER_POLL_MS) || 25000;
  var FEED_POLL_MS = Number(CFG.FEED_POLL_MS) || 28000;

  var KEY_SESSION = "ai_office_session";
  var KEY_TURNS = "ai_office_meeting_turns";
  var KEY_TARGET = "ai_office_target";
  var KEY_MODE = "ai_office_mode";

  var SOURCE_LABEL = { web: "나", "agent-room": "메타 뮤즈", pickle: "피클 AI" };
  var AVATAR_TEXT = { "agent-room": "뮤", pickle: "피" };
  var TURN_CHOICES = [4, 6, 8];

  var state = {
    session: null,
    tab: "order",
    target: "agent-room",
    mode: "single",
    turns: 4,
    feed: [],
    seenPending: {},
    inbox: [],
    busy: false,
    cleaned: false,
    timers: { order: null, feed: null }
  };

  /* ------------------------------------------------------------------ */
  /* 작은 도우미                                                         */
  /* ------------------------------------------------------------------ */

  function $(id) {
    return document.getElementById(id);
  }

  function on(target, event, handler) {
    if (target) target.addEventListener(event, handler);
  }

  function node(tag, className, text) {
    var element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined && text !== null) element.textContent = String(text);
    return element;
  }

  function readStore(key) {
    try {
      return window.sessionStorage.getItem(key);
    } catch (error) {
      return null;
    }
  }

  function writeStore(key, value) {
    try {
      window.sessionStorage.setItem(key, value);
    } catch (error) {
      /* 사생활 보호 모드 등에서 저장이 막혀도 화면은 계속 동작한다. */
    }
  }

  function dropStore(key) {
    try {
      window.sessionStorage.removeItem(key);
    } catch (error) {
      /* 무시 */
    }
  }

  function formatTime(value) {
    if (!value) return "";
    var date = new Date(value);
    if (isNaN(date.getTime())) return "";
    var hours = date.getHours();
    var minutes = date.getMinutes();
    return (hours < 10 ? "0" : "") + hours + ":" + (minutes < 10 ? "0" : "") + minutes;
  }

  /* ------------------------------------------------------------------ */
  /* 서버 호출                                                           */
  /* ------------------------------------------------------------------ */

  function request(path, options) {
    var opts = options || {};
    var headers = { Accept: "application/json" };
    if (opts.body !== undefined) headers["Content-Type"] = "application/json";
    if (state.session && state.session.token) headers.Authorization = "Bearer " + state.session.token;

    return fetch(BASE_URL + path, {
      method: opts.method || "GET",
      headers: headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body)
    }).then(function (response) {
      if (response.status === 401) {
        signOut("세션이 만료됐어요. 다시 로그인해 주세요.");
        var unauthorized = new Error("unauthorized");
        unauthorized.status = 401;
        throw unauthorized;
      }
      return response.text().then(function (text) {
        var data = {};
        if (text) {
          try {
            data = JSON.parse(text);
          } catch (error) {
            data = {};
          }
        }
        if (!response.ok) {
          var message = data && data.detail ? String(data.detail) : "요청에 실패했어요 (" + response.status + ")";
          var failure = new Error(message);
          failure.status = response.status;
          throw failure;
        }
        return data;
      });
    });
  }

  /* ------------------------------------------------------------------ */
  /* 로그인 / 세션                                                       */
  /* ------------------------------------------------------------------ */

  function loadSession() {
    var raw = readStore(KEY_SESSION);
    if (!raw) return null;
    try {
      var session = JSON.parse(raw);
      if (!session || !session.token) return null;
      if (session.expiresAt && Date.now() >= Number(session.expiresAt)) {
        dropStore(KEY_SESSION);
        return null;
      }
      return session;
    } catch (error) {
      dropStore(KEY_SESSION);
      return null;
    }
  }

  function saveSession(session) {
    state.session = session;
    writeStore(KEY_SESSION, JSON.stringify(session));
  }

  function showLoginMessage(text, isError) {
    var box = $("login-message");
    if (!box) return;
    box.textContent = text;
    box.hidden = false;
    box.classList.toggle("warn", !!isError);
  }

  function hideLoginMessage() {
    var box = $("login-message");
    if (!box) return;
    box.hidden = true;
    box.textContent = "";
  }

  function showConfigWarning(text) {
    var box = $("config-warning");
    if (!box) return;
    box.textContent = text;
    box.hidden = false;
  }

  function handleCredential(response) {
    if (!response || !response.credential) {
      showLoginMessage("Google 로그인 정보를 받지 못했어요.", true);
      return;
    }
    showLoginMessage("로그인 확인 중…");
    fetch(BASE_URL + "/api/auth/google", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ id_token: response.credential })
    })
      .then(function (result) {
        return result.text().then(function (text) {
          var data = {};
          if (text) {
            try {
              data = JSON.parse(text);
            } catch (error) {
              data = {};
            }
          }
          if (!result.ok) {
            throw new Error(data.detail || "로그인에 실패했어요 (" + result.status + ")");
          }
          return data;
        });
      })
      .then(function (data) {
        saveSession({
          token: data.session_token,
          email: data.email,
          expiresAt: Date.now() + (Number(data.expires_in) || 86400) * 1000
        });
        hideLoginMessage();
        enterApp();
      })
      .catch(function (error) {
        showLoginMessage(error.message || "로그인에 실패했어요.", true);
      });
  }

  var googleRendered = false;

  function initGoogle() {
    if (googleRendered) return;
    if (!window.google || !window.google.accounts || !window.google.accounts.id) {
      return;
    }
    try {
      window.google.accounts.id.initialize({
        client_id: CLIENT_ID,
        callback: handleCredential,
        auto_select: false,
        cancel_on_tap_outside: true
      });
      var slot = $("google-button");
      if (slot) {
        slot.textContent = "";
        window.google.accounts.id.renderButton(slot, {
          theme: "outline",
          size: "large",
          shape: "pill",
          text: "signin_with",
          logo_alignment: "left",
          locale: "ko"
        });
      }
      googleRendered = true;
      hideLoginMessage();
    } catch (error) {
      showLoginMessage("Google 로그인을 준비하지 못했어요: " + (error.message || ""), true);
    }
  }

  function waitForGoogle(attempt) {
    var tries = attempt || 0;
    if (googleRendered || !CLIENT_ID) return;
    if (window.google && window.google.accounts && window.google.accounts.id) {
      initGoogle();
      return;
    }
    if (tries > 40) {
      showLoginMessage("Google 로그인 스크립트를 불러오지 못했어요. 새로고침해 주세요.", true);
      return;
    }
    window.setTimeout(function () {
      waitForGoogle(tries + 1);
    }, 250);
  }

  function showGate() {
    var gate = $("login-gate");
    var body = $("app-body");
    if (gate) gate.hidden = false;
    if (body) body.hidden = true;
    if ($("who")) $("who").hidden = true;
    if ($("logout")) $("logout").hidden = true;
  }

  function enterApp() {
    var gate = $("login-gate");
    var body = $("app-body");
    if (gate) gate.hidden = true;
    if (body) body.hidden = false;
    if ($("who")) {
      $("who").textContent = state.session ? state.session.email : "";
      $("who").hidden = false;
    }
    if ($("logout")) $("logout").hidden = false;
    applySelections();
    setTab(state.tab);
    startTimers();
  }

  function signOut(message) {
    stopTimers();
    dropStore(KEY_SESSION);
    state.session = null;
    state.feed = [];
    state.inbox = [];
    state.seenPending = {};
    var log = $("chat-log");
    if (log) log.textContent = "";
    renderInbox();
    showGate();
    if (message) {
      showLoginMessage(message, true);
    } else {
      hideLoginMessage();
    }
    if (CLIENT_ID && window.google && window.google.accounts) {
      try {
        window.google.accounts.id.disableAutoSelect();
      } catch (error) {
        /* 무시 */
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /* 선택 상태 (대상 · 방식 · 턴 수)                                     */
  /* ------------------------------------------------------------------ */

  function setTarget(target) {
    state.target = target === "pickle" ? "pickle" : "agent-room";
    writeStore(KEY_TARGET, state.target);
    var picker = $("target-picker");
    if (picker) {
      Array.prototype.forEach.call(picker.querySelectorAll("[data-target]"), function (button) {
        var active = button.getAttribute("data-target") === state.target;
        button.classList.toggle("is-active", active);
        button.setAttribute("aria-pressed", active ? "true" : "false");
      });
    }
  }

  function setMode(mode) {
    state.mode = mode === "meeting" ? "meeting" : "single";
    writeStore(KEY_MODE, state.mode);
    var meeting = state.mode === "meeting";

    ["order-mode-picker", "room-mode-picker"].forEach(function (id) {
      var picker = $(id);
      if (!picker) return;
      Array.prototype.forEach.call(picker.querySelectorAll("[data-mode]"), function (button) {
        var active = button.getAttribute("data-mode") === state.mode;
        button.classList.toggle("is-active", active);
        button.setAttribute("aria-pressed", active ? "true" : "false");
      });
    });

    if ($("order-turns-wrap")) $("order-turns-wrap").hidden = !meeting;
    if ($("room-turns-picker")) $("room-turns-picker").hidden = !meeting;

    if ($("order-hint")) {
      $("order-hint").textContent = meeting
        ? "자동 회의 " + state.turns + "턴 · 메타 뮤즈와 피클 AI가 번갈아 답해요."
        : "한 번 묻고 한 번 답해요. 25초마다 도착한 메시지를 확인합니다.";
    }
    if ($("room-hint")) {
      $("room-hint").textContent = meeting
        ? "자동 회의 " + state.turns + "턴 · 뮤즈가 열고 피클이 이어받아요."
        : "한 번 묻고 한 번 답해요.";
    }
    if ($("order-input")) {
      $("order-input").placeholder = meeting ? "회의 주제를 적어 주세요 (예: 내년 사업수지 검토)" : "한 가지만 물어보세요";
    }
    if ($("room-input")) {
      $("room-input").placeholder = meeting ? "회의 주제를 적어 주세요" : "무엇이든 물어보세요";
    }
  }

  function setTurns(turns) {
    var value = Number(turns);
    if (TURN_CHOICES.indexOf(value) === -1) value = 4;
    state.turns = value;
    writeStore(KEY_TURNS, String(value));

    ["order-turns-picker", "room-turns-picker"].forEach(function (id) {
      var picker = $(id);
      if (!picker) return;
      Array.prototype.forEach.call(picker.querySelectorAll("[data-turns]"), function (button) {
        var active = Number(button.getAttribute("data-turns")) === value;
        button.classList.toggle("is-active", active);
        button.setAttribute("aria-pressed", active ? "true" : "false");
      });
    });
    setMode(state.mode); // 안내 문구를 턴 수에 맞춰 다시 쓴다.
  }

  function applySelections() {
    setTarget(state.target);
    setTurns(state.turns);
  }

  /* ------------------------------------------------------------------ */
  /* 에이전트 채팅방                                                     */
  /* ------------------------------------------------------------------ */

  function stripMeetingPrefix(text) {
    var value = text === undefined || text === null ? "" : String(text);
    var relayed = value.match(/^\[자동 회의 \d+\/\d+\]\s*주제:\s*([\s\S]*?)\n직전 답변/);
    if (relayed) return relayed[1].trim();
    return value.replace(/^\[자동 회의 \d+\/\d+\]\s*주제:\s*/, "").trim();
  }

  function topicOf(item) {
    if (!item) return "";
    if (item.topic) return String(item.topic);
    return stripMeetingPrefix(item.message);
  }

  // source는 이 메시지를 받는 쪽이다. web/agent-room은 메타 뮤즈가, pickle은 피클 AI가 답한다.
  function replySpeaker(item) {
    return item && item.source === "pickle" ? "pickle" : "agent-room";
  }

  function bubbleRow(item, kind, text, meta) {
    var row = node("div", "msg" + (kind === "me" ? " me" : ""));
    if (kind !== "me") {
      var avatar = node("span", "avatar " + kind, AVATAR_TEXT[kind] || "?");
      avatar.setAttribute("aria-hidden", "true");
      row.appendChild(avatar);
    }
    var body = node("div", "msg-body");
    if (kind !== "me") {
      body.appendChild(node("span", "speaker", SOURCE_LABEL[kind] || kind));
    }
    var bubble = node("div", "bubble " + (kind === "me" ? "me" : kind));
    if (meta && meta.waiting) bubble.classList.add("pending");
    bubble.textContent = text;
    body.appendChild(bubble);

    var foot = node("div", "bubble-foot");
    if (meta && meta.maxTurns > 1) {
      foot.appendChild(node("span", "turn-chip", "회의 " + meta.turn + "/" + meta.maxTurns));
    }
    var stamp = formatTime(meta && meta.time);
    if (stamp) foot.appendChild(node("span", "", stamp));
    if (meta && meta.waiting) foot.appendChild(node("span", "", "· 답변 대기"));
    if (foot.childNodes.length) body.appendChild(foot);

    row.appendChild(body);
    return row;
  }

  function renderFeed() {
    var log = $("chat-log");
    if (!log) return;
    var items = state.feed || [];
    var stickToBottom = log.scrollTop + log.clientHeight >= log.scrollHeight - 48;

    log.textContent = "";
    log.classList.toggle("is-clean", state.cleaned);

    if (!items.length) {
      log.appendChild(
        node("p", "chat-empty", "아직 대화가 없어요. 아래에서 질문을 보내거나 자동 회의를 시작해 보세요.")
      );
      return;
    }

    items.forEach(function (item) {
      var turn = Number(item.turn_index) || 1;
      var maxTurns = Number(item.max_turns) || 1;
      var waiting = item.status === "pending";

      if (maxTurns > 1 && turn >= 2) {
        // 2턴 이후 중계문은 말풍선 대신 가운데 한 줄 배지로 접는다.
        var badge = node("div", "relay-badge");
        badge.textContent =
          "🤝 회의 " +
          turn +
          "/" +
          maxTurns +
          "·" +
          (SOURCE_LABEL[item.source] || item.source) +
          "에게 전달 중" +
          (waiting ? "" : " · 전달됨");
        log.appendChild(badge);
      } else {
        log.appendChild(
          bubbleRow(item, "me", topicOf(item), {
            turn: turn,
            maxTurns: maxTurns,
            time: item.created_at,
            waiting: waiting
          })
        );
      }

      if (item.reply) {
        log.appendChild(
          bubbleRow(item, replySpeaker(item), item.reply, {
            turn: turn,
            maxTurns: maxTurns,
            time: item.replied_at || item.created_at
          })
        );
      }
    });

    log.scrollTop = stickToBottom ? log.scrollHeight : log.scrollTop;
  }

  function setRoomStatus(text, isError) {
    var line = $("room-status");
    if (!line) return;
    line.textContent = text;
    line.hidden = !text;
    line.classList.toggle("error", !!isError);
  }

  function setSyncState(text) {
    var label = $("room-sync");
    if (label) label.textContent = text;
  }

  function updateRoomStatus() {
    var items = state.feed || [];
    if (!items.length) {
      setRoomStatus("");
      return;
    }
    var last = items[items.length - 1];
    var maxTurns = Number(last.max_turns) || 1;
    var turn = Number(last.turn_index) || 1;

    if (last.status === "pending") {
      setRoomStatus(
        (maxTurns > 1 ? "회의 " + turn + "/" + maxTurns + " · " : "") + "다음 답변을 기다려요"
      );
    } else if (maxTurns > 1 && turn >= maxTurns) {
      setRoomStatus("회의 " + maxTurns + "/" + maxTurns + " · 회의가 끝났어요.");
    } else {
      setRoomStatus("답변이 도착했어요.");
    }
  }

  function syncFeed(silent) {
    if (!BASE_URL || !state.session) return Promise.resolve();
    return request("/api/agent-chat/feed")
      .then(function (data) {
        state.feed = (data && data.items) || [];
        renderFeed();
        updateRoomStatus();
        setSyncState("마지막 동기화 " + formatTime(new Date().toISOString()) + " · 28초마다");
      })
      .catch(function (error) {
        if (error.status === 401) return;
        if (!silent) setRoomStatus("대화를 불러오지 못했어요: " + error.message, true);
        setSyncState("동기화 실패 · 잠시 후 다시 시도");
      });
  }

  function sendRoom() {
    if (state.busy) return;
    var input = $("room-input");
    if (!input) return;
    var message = input.value.trim();
    if (!message) {
      input.focus();
      return;
    }
    var meeting = state.mode === "meeting";
    var payload = {
      message: message,
      source: "web",
      meeting_turns: meeting ? state.turns : 1
    };

    setBusy(true);
    request("/api/muse-chat/send", { method: "POST", body: payload })
      .then(function () {
        input.value = "";
        setRoomStatus(
          meeting
            ? "자동 회의를 시작했어요 · 회의 " + state.turns + "턴"
            : "질문을 보냈어요. 다음 답변을 기다려요"
        );
        return syncFeed(true);
      })
      .catch(function (error) {
        if (error.status !== 401) setRoomStatus("보내지 못했어요: " + error.message, true);
      })
      .then(function () {
        setBusy(false);
      });
  }

  /* ------------------------------------------------------------------ */
  /* 비서실 지시 탭                                                      */
  /* ------------------------------------------------------------------ */

  function setOrderStatus(text, isError) {
    var line = $("order-status");
    if (!line) return;
    line.textContent = text;
    line.hidden = !text;
    line.classList.toggle("error", !!isError);
  }

  function renderInbox() {
    var list = $("inbox-list");
    var empty = $("inbox-empty");
    var count = $("inbox-count");
    if (!list) return;

    list.textContent = "";
    var items = state.inbox || [];
    if (count) count.textContent = String(items.length);
    if (empty) empty.hidden = items.length > 0;

    items.forEach(function (item) {
      var li = node("li", "inbox-item");

      var meta = node("div", "inbox-meta");
      var kind = item.source === "pickle" ? "pickle" : item.source === "web" ? "web" : "muse";
      meta.appendChild(node("span", "badge " + kind, SOURCE_LABEL[item.source] || item.source));
      if (Number(item.max_turns) > 1) {
        meta.appendChild(node("span", "badge muse", "회의 " + item.turn_index + "/" + item.max_turns));
      }
      meta.appendChild(node("span", "", formatTime(item.created_at)));
      li.appendChild(meta);

      var text = topicOf(item);
      if (text.length > 240) text = text.slice(0, 240) + "…";
      li.appendChild(node("div", "inbox-text", text));
      list.appendChild(li);
    });
  }

  function rememberInbox(items) {
    items.forEach(function (item) {
      state.seenPending[item.id] = true;
    });
    state.inbox = items
      .slice()
      .reverse()
      .concat(state.inbox)
      .slice(0, 30);
    renderInbox();
  }

  function pollOrder(silent) {
    if (!BASE_URL || !state.session) return Promise.resolve();
    return request("/api/muse-chat/pending")
      .then(function (data) {
        var items = (data && data.items) || [];
        var fresh = items.filter(function (item) {
          return !item.acked && !state.seenPending[item.id];
        });
        if (!fresh.length) {
          if (!silent) setOrderStatus("새로 도착한 메시지는 없어요.");
          return undefined;
        }
        rememberInbox(fresh);
        setOrderStatus("새 메시지 " + fresh.length + "건을 확인했어요.");
        return request("/api/muse-chat/ack", {
          method: "POST",
          body: {
            ids: fresh.map(function (item) {
              return item.id;
            })
          }
        });
      })
      .catch(function (error) {
        if (error.status === 401) return;
        if (!silent) setOrderStatus("메시지를 확인하지 못했어요: " + error.message, true);
      });
  }

  function sendOrder() {
    if (state.busy) return;
    var input = $("order-input");
    if (!input) return;
    var message = input.value.trim();
    if (!message) {
      input.focus();
      return;
    }
    var meeting = state.mode === "meeting";
    var payload = {
      message: message,
      source: state.target,
      meeting_turns: meeting ? state.turns : 1
    };

    setBusy(true);
    request("/api/muse-chat/send", { method: "POST", body: payload })
      .then(function (data) {
        input.value = "";
        if (data && data.item && data.item.id) {
          // 방금 보낸 지시는 '도착한 메시지'로 다시 띄우지 않는다.
          state.seenPending[data.item.id] = true;
        }
        setOrderStatus(
          (meeting ? "자동 회의 " + state.turns + "턴을 시작했어요" : "지시를 보냈어요") +
            " · 25초마다 도착한 메시지를 확인합니다."
        );
        return pollOrder(true);
      })
      .catch(function (error) {
        if (error.status !== 401) setOrderStatus("보내지 못했어요: " + error.message, true);
      })
      .then(function () {
        setBusy(false);
      });
  }

  /* ------------------------------------------------------------------ */
  /* 탭 · 타이머                                                         */
  /* ------------------------------------------------------------------ */

  function setTab(tab) {
    state.tab = tab === "room" ? "room" : "order";
    var tabs = [$("tab-order"), $("tab-room")];
    tabs.forEach(function (button) {
      if (!button) return;
      var active = button.getAttribute("data-tab") === state.tab;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", active ? "true" : "false");
    });
    if ($("panel-order")) $("panel-order").hidden = state.tab !== "order";
    if ($("panel-room")) $("panel-room").hidden = state.tab !== "room";

    if (!state.session) return;
    if (state.tab === "room") {
      syncFeed(true);
    } else {
      pollOrder(true);
    }
  }

  function stopTimers() {
    if (state.timers.order) window.clearInterval(state.timers.order);
    if (state.timers.feed) window.clearInterval(state.timers.feed);
    state.timers.order = null;
    state.timers.feed = null;
  }

  function startTimers() {
    stopTimers();
    state.timers.order = window.setInterval(function () {
      if (!document.hidden) pollOrder(true);
    }, ORDER_POLL_MS);
    state.timers.feed = window.setInterval(function () {
      if (!document.hidden && state.tab === "room") syncFeed(true);
    }, FEED_POLL_MS);
  }

  function setBusy(busy) {
    state.busy = !!busy;
    [$("order-send"), $("room-send")].forEach(function (button) {
      if (button) button.disabled = state.busy;
    });
  }

  /* ------------------------------------------------------------------ */
  /* 이벤트 연결                                                         */
  /* ------------------------------------------------------------------ */

  function wireEvents() {
    on($("target-picker"), "click", function (event) {
      var button = event.target.closest ? event.target.closest("[data-target]") : null;
      if (button) setTarget(button.getAttribute("data-target"));
    });

    ["order-mode-picker", "room-mode-picker"].forEach(function (id) {
      on($(id), "click", function (event) {
        var button = event.target.closest ? event.target.closest("[data-mode]") : null;
        if (button) setMode(button.getAttribute("data-mode"));
      });
    });

    ["order-turns-picker", "room-turns-picker"].forEach(function (id) {
      on($(id), "click", function (event) {
        var button = event.target.closest ? event.target.closest("[data-turns]") : null;
        if (button) setTurns(button.getAttribute("data-turns"));
      });
    });

    on($("tab-order"), "click", function () {
      setTab("order");
    });
    on($("tab-room"), "click", function () {
      setTab("room");
    });

    on($("order-send"), "click", sendOrder);
    on($("room-send"), "click", sendRoom);

    [$("order-input"), $("room-input")].forEach(function (input) {
      on(input, "keydown", function (event) {
        if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
          event.preventDefault();
          if (input === $("order-input")) sendOrder();
          else sendRoom();
        }
      });
    });

    on($("room-clean"), "click", function () {
      state.cleaned = true;
      if ($("chat-log")) $("chat-log").classList.add("is-clean");
      setRoomStatus("중계 표시를 접었어요. '되돌리기'로 다시 펼칠 수 있어요.");
    });

    on($("room-undo"), "click", function () {
      state.cleaned = false;
      if ($("chat-log")) $("chat-log").classList.remove("is-clean");
      setRoomStatus("중계 표시를 다시 펼쳤어요.");
    });

    on($("logout"), "click", function () {
      signOut("로그아웃했어요.");
    });

    document.addEventListener("visibilitychange", function () {
      if (document.hidden || !state.session) return;
      if (state.tab === "room") syncFeed(true);
      else pollOrder(true);
    });
  }

  /* ------------------------------------------------------------------ */
  /* 시작                                                                */
  /* ------------------------------------------------------------------ */

  function boot() {
    var storedTurns = Number(readStore(KEY_TURNS));
    state.turns = TURN_CHOICES.indexOf(storedTurns) === -1 ? 4 : storedTurns;
    state.mode = readStore(KEY_MODE) === "meeting" ? "meeting" : "single";
    state.target = readStore(KEY_TARGET) === "pickle" ? "pickle" : "agent-room";

    wireEvents();
    applySelections();
    renderInbox();

    var missing = [];
    if (!CLIENT_ID) missing.push("GOOGLE_CLIENT_ID");
    if (!BASE_URL) missing.push("RELAY_BASE_URL");

    if (missing.length) {
      showGate();
      showConfigWarning(
        "config.js에 " + missing.join(", ") + " 값이 비어 있어요. 값을 채운 뒤 새로고침해 주세요."
      );
      return;
    }

    var session = loadSession();
    if (session) {
      state.session = session;
      enterApp();
    } else {
      showGate();
      initGoogle();
      waitForGoogle(0);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
