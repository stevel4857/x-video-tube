// Runs in the page world at document_start. It only watches the GraphQL
// responses X's own page already requested. It does not add headers, change
// requests, or send requests of its own.
(function () {
  if (window.__xvtGraphqlObserverInstalled) return;
  window.__xvtGraphqlObserverInstalled = true;

  window.__xvtGraphqlQueue = window.__xvtGraphqlQueue || [];

  function capturePopup() {
    try { return window.name === "xvt-bookmarks-capture" || window.name === "xvt-timeline-capture"; } catch (e) { return false; }
  }

  function closeCapturePopup(operation) {
    if (!capturePopup()) return;
    var op = String(operation || "");
    if (window.name === "xvt-timeline-capture" || window.name === "xvt-bookmarks-capture") return;
    if (!/BookmarkTimeline|Bookmarks/i.test(op)) return;
    setTimeout(function () { try { window.close(); } catch (e) { /* ignore */ } }, 300);
  }

  function relayWrite(data) {
    if (!data || data.source !== "xvt-write-request" || !data.id || !data.url) return;
    var headers = {};
    var incoming = data.headers && typeof data.headers === "object" ? data.headers : {};
    Object.keys(incoming).forEach(function (key) {
      if (String(key).toLowerCase() === ["x-client", "transaction-id"].join("-")) return;
      headers[key] = incoming[key];
    });
    window.fetch(data.url, {
      method: "POST",
      credentials: "include",
      headers: headers,
      body: data.body || ""
    }).then(function (response) {
      return response.json().catch(function () { return null; }).then(function (body) {
        window.postMessage({ source: "xvt-write-response", id: data.id, httpStatus: response.status, body: body }, "*");
      });
    }).catch(function () {
      window.postMessage({ source: "xvt-write-response", id: data.id, httpStatus: 0, body: null }, "*");
    });
  }

  window.addEventListener("message", function (event) {
    if (event.source !== window) return;
    relayWrite(event.data);
    replayCaptured(event.data);
  });

  function captureProfileFromHome() {
    if (window.name !== "xvt-timeline-capture") return;
    var handle = "";
    try { handle = String(localStorage.getItem("xvtTimelineCaptureHandle") || "").replace(/^@+/, ""); } catch (e) { handle = ""; }
    if (!handle) return;
    var tries = 0;
    var timer = setInterval(function () {
      tries++;
      var path = String(location.pathname || "").toLowerCase();
      if (path === "/" + handle.toLowerCase() || path.indexOf("/" + handle.toLowerCase() + "/") === 0) {
        var tabs = document.querySelectorAll('[role="tab"], a, button');
        for (var i = 0; i < tabs.length; i++) {
          var label = String(tabs[i].textContent || "").replace(/\s+/g, " ").trim();
          if (/^reposts$/i.test(label)) { try { tabs[i].click(); } catch (e) { /* ignore */ } break; }
        }
        if (tries > 8) clearInterval(timer);
        return;
      }
      var link = document.querySelector('a[data-testid="AppTabBar_Profile_Link"]');
      if (link) {
        try { link.click(); } catch (e) { /* ignore */ }
      } else if (tries > 3) {
        try {
          history.pushState({}, "", "/" + handle);
          window.dispatchEvent(new PopStateEvent("popstate", { state: history.state }));
        } catch (e) { /* ignore */ }
      }
      if (tries > 20) clearInterval(timer);
    }, 500);
  }

  if (capturePopup()) {
    captureProfileFromHome();
    try { console.info("MorphX capture observer ready", window.name); } catch (e) { /* ignore */ }
    try {
      if (window.opener) window.opener.postMessage({ source: "xvt-graphql", operation: "CaptureObserverReady", body: { ready: true }, status: 200 }, "*");
    } catch (e) { /* ignore */ }
    setTimeout(function () { try { window.close(); } catch (e) { /* ignore */ } }, 15000);
  }

  function graphqlUrl(url) {
    return /\/(?:i\/api\/)?graphql\//.test(String(url || ""));
  }

  function operationFromUrl(url) {
    var text = String(url || "");
    var match = text.match(/\/(?:i\/api\/)?graphql\/[A-Za-z0-9_-]+\/([A-Za-z0-9_]+)/);
    if (match) return match[1];
    var named = text.match(/[?&]operationName=([A-Za-z0-9_]+)/);
    return named ? named[1] : "";
  }

  function operationFromBody(body) {
    if (!body) return "";
    if (typeof body === "string") {
      var named = body.match(/"operationName"\s*:\s*"([A-Za-z0-9_]+)"/);
      return named ? named[1] : "";
    }
    if (typeof body === "object" && body.operationName) return String(body.operationName);
    return "";
  }

  function bodyLooksUseful(node, depth, seen) {
    if (!node || typeof node !== "object" || depth > 8 || seen.has(node)) return false;
    seen.add(node);
    if (Array.isArray(node)) {
      for (var i = 0; i < node.length && i < 40; i++) {
        if (bodyLooksUseful(node[i], depth + 1, seen)) return true;
      }
      return false;
    }
    if (node.tweet_results || node.tweetResult || node.tweetResults) return true;
    if (Array.isArray(node.instructions) && node.instructions.length) return true;
    if (node.bookmark_timeline_v2 || node.bookmark_timeline) return true;
    if (node.user_result_by_screen_name || node.profile_user_originals_timeline || node.profile_user_reposts_timeline) return true;
    var keys = Object.keys(node);
    for (var k = 0; k < keys.length; k++) {
      if (bodyLooksUseful(node[keys[k]], depth + 1, seen)) return true;
    }
    return false;
  }

  function postTo(target, message) {
    if (!target || target === window) return;
    try { target.postMessage(message, "*"); } catch (e) { /* ignore */ }
  }

  function publish(operation, body, status) {
    if (!operation || body == null) return;
    var message = { source: "xvt-graphql", operation: operation, body: body, status: status || 200 };
    window.__xvtGraphqlQueue.push(message);
    closeCapturePopup(operation);
    try { console.info("MorphX captured " + operation); } catch (e) { /* ignore */ }
    try { window.postMessage(message, "*"); } catch (e) { /* ignore */ }
    postTo(window.parent, message);
    postTo(window.top, message);
    postTo(window.opener, message);
    try {
      if (typeof BroadcastChannel === "function") {
        var channel = new BroadcastChannel("xvt-graphql");
        channel.postMessage(message);
        channel.close();
      }
    } catch (e) { /* ignore */ }
  }

  function headerMap(input, init) {
    var headers = {};
    function take(source) {
      if (!source) return;
      try {
        if (typeof source.forEach === "function") {
          source.forEach(function (value, key) { headers[key] = value; });
          return;
        }
      } catch (e) { /* fall through */ }
      if (Array.isArray(source)) {
        for (var i = 0; i < source.length; i++) {
          if (source[i] && source[i].length) headers[source[i][0]] = source[i][1];
        }
        return;
      }
      if (typeof source === "object") {
        Object.keys(source).forEach(function (key) { headers[key] = source[key]; });
      }
    }
    if (input && typeof input === "object") take(input.headers);
    if (init) take(init.headers);
    return headers;
  }

  function rememberHomeRequest(url, method, headers, body) {
    var record = {
      url: String(url),
      method: method || "GET",
      headers: headers || {},
      body: typeof body === "string" ? body : "",
      at: Date.now()
    };
    var op = operationFromUrl(url);
    if (!window.__xvtTimelineRequests) window.__xvtTimelineRequests = {};
    if (op) window.__xvtTimelineRequests[op] = record;
    if (/^(HomeTimeline|HomeLatestTimeline|HomeLatestTimelineQuery)$/.test(op)) {
      window.__xvtHomeTimelineRequest = record;
      window.__xvtLastHomeOp = op;
    }
    if (/^(BookmarkTimeline|Bookmarks)$/.test(op)) {
      window.__xvtBookmarkTimelineRequest = record;
    }
  }

  function replayHeaders(captured) {
    var headers = {};
    var incoming = captured && captured.headers ? captured.headers : {};
    Object.keys(incoming).forEach(function (key) { headers[key] = incoming[key]; });
    if (!headers["x-csrf-token"] && !headers["X-Csrf-Token"]) {
      var match = String(document.cookie || "").match(/(?:^|;\s*)ct0=([^;]+)/);
      if (match) headers["x-csrf-token"] = decodeURIComponent(match[1]);
    }
    return headers;
  }

  function withCursor(variables, cursor, seenTweetIds) {
    var vars = {};
    var source = variables && typeof variables === "object" ? variables : {};
    Object.keys(source).forEach(function (key) { vars[key] = source[key]; });
    if (cursor) vars.cursor = cursor;
    else delete vars.cursor;
    if (vars.requestContext === "launch") delete vars.requestContext;
    if (seenTweetIds && Object.prototype.hasOwnProperty.call(vars, "seenTweetIds")) vars.seenTweetIds = seenTweetIds;
    return vars;
  }

  function replayCaptured(data) {
    if (!data || data.source !== "xvt-replay-request" || !data.id) return;
    var store = window.__xvtTimelineRequests || {};
    var captured = (data.op && store[data.op]) || null;
    if (!captured && data.kind === "bookmark") captured = window.__xvtBookmarkTimelineRequest;
    if (!captured && data.kind === "home") captured = window.__xvtHomeTimelineRequest;
    if (!captured || !captured.url) {
      window.postMessage({ source: "xvt-replay-response", id: data.id, httpStatus: 0, body: null, text: "no captured request" }, "*");
      return;
    }
    var method = String(captured.method || "GET").toUpperCase();
    var url = captured.url;
    var body = "";
    try {
      if (method === "POST" && captured.body) {
        var payload = JSON.parse(captured.body);
        payload.variables = withCursor(payload.variables, data.cursor || "", data.seenTweetIds || null);
        body = JSON.stringify(payload);
      } else {
        var parsed = new URL(captured.url, location.href);
        var vars = {};
        try { vars = JSON.parse(parsed.searchParams.get("variables") || "{}"); } catch (e) { vars = {}; }
        parsed.searchParams.set("variables", JSON.stringify(withCursor(vars, data.cursor || "", data.seenTweetIds || null)));
        url = parsed.toString();
        method = "GET";
      }
    } catch (e) {
      window.postMessage({ source: "xvt-replay-response", id: data.id, httpStatus: 0, body: null, text: "bad captured request" }, "*");
      return;
    }
    window.fetch(url, {
      method: method,
      credentials: "include",
      headers: replayHeaders(captured),
      body: method === "POST" ? body : undefined
    }).then(function (response) {
      return response.text().then(function (text) {
        var parsedBody = null;
        try { parsedBody = JSON.parse(text); } catch (e) { parsedBody = null; }
        window.postMessage({
          source: "xvt-replay-response",
          id: data.id,
          httpStatus: response.status,
          body: parsedBody,
          text: String(text || "").slice(0, 500),
          method: method,
          url: url
        }, "*");
      });
    }).catch(function () {
      window.postMessage({ source: "xvt-replay-response", id: data.id, httpStatus: 0, body: null, text: "replay failed" }, "*");
    });
  }

  function observeBody(url, requestBody, response) {
    if (!graphqlUrl(url) || !response || typeof response.clone !== "function") return;
    var operation = operationFromUrl(url) || operationFromBody(requestBody) || "GraphQL";
    try {
      if (response.status === 429) {
        publish(operation, { errors: [{ message: "Rate limit exceeded", code: 88 }] }, 429);
        return;
      }
      response.clone().json().then(function (body) {
        if (!bodyLooksUseful(body, 0, typeof Set === "function" ? new Set() : { has: function () { return false; }, add: function () {} })) return;
        publish(operation, body, response.status);
      }).catch(function () { /* the page still owns the original response */ });
    } catch (e) { /* ignore */ }
  }

  var originalFetch = window.fetch;
  if (typeof originalFetch === "function") {
    window.fetch = function () {
      var args = arguments;
      var input = args[0];
      var init = args[1] || {};
      var url = typeof input === "string" ? input : (input && input.url) || "";
      var requestBody = init && init.body;
      rememberHomeRequest(url, (init && init.method) || (input && input.method) || "GET", headerMap(input, init), requestBody);
      return originalFetch.apply(this, args).then(function (response) {
        observeBody(url, requestBody, response);
        return response;
      });
    };
  }

  var xhrOpen = XMLHttpRequest.prototype.open;
  var xhrSend = XMLHttpRequest.prototype.send;
  var xhrSetHeader = XMLHttpRequest.prototype.setRequestHeader;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__xvtGraphqlUrl = url;
    this.__xvtGraphqlMethod = method;
    this.__xvtGraphqlHeaders = {};
    return xhrOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.setRequestHeader = function (key, value) {
    try {
      if (!this.__xvtGraphqlHeaders) this.__xvtGraphqlHeaders = {};
      this.__xvtGraphqlHeaders[key] = value;
    } catch (e) { /* ignore */ }
    return xhrSetHeader.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function (body) {
    var xhr = this;
    xhr.__xvtGraphqlBody = body;
    rememberHomeRequest(xhr.__xvtGraphqlUrl || "", xhr.__xvtGraphqlMethod || "GET", xhr.__xvtGraphqlHeaders || {}, body);
    xhr.addEventListener("load", function () {
      var url = xhr.__xvtGraphqlUrl || "";
      if (!graphqlUrl(url)) return;
      var operation = operationFromUrl(url) || operationFromBody(xhr.__xvtGraphqlBody) || "GraphQL";
      try {
        var parsed = xhr.responseType === "json" ? xhr.response : JSON.parse(xhr.responseText || "null");
        if (!bodyLooksUseful(parsed, 0, typeof Set === "function" ? new Set() : { has: function () { return false; }, add: function () {} })) return;
        publish(operation, parsed, xhr.status);
      } catch (e) { /* ignore */ }
    });
    return xhrSend.apply(this, arguments);
  };
})();
