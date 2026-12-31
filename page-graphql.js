// Runs in the page world at document_start. It only watches the GraphQL
// responses X's own page already requested. It does not add headers, change
// requests, or send requests of its own.
(function () {
  if (window.__xvtGraphqlObserverInstalled) return;
  window.__xvtGraphqlObserverInstalled = true;

  var OPS = {
    HomeLatestTimelineQuery: true,
    HomeTimeline: true,
    TweetDetail: true,
    BookmarkTimeline: true,
    BookmarkFoldersSlice: true
  };

  window.__xvtGraphqlQueue = window.__xvtGraphqlQueue || [];

  function operationFromUrl(url) {
    var text = String(url || "");
    var match = text.match(/\/(?:i\/api\/)?graphql\/[A-Za-z0-9_-]+\/([A-Za-z0-9_]+)/);
    if (!match || !OPS[match[1]]) return "";
    return match[1];
  }

  function publish(operation, body) {
    if (!operation || body == null) return;
    var message = { source: "xvt-graphql", operation: operation, body: body };
    window.__xvtGraphqlQueue.push(message);
    try { console.info("MorphX captured " + operation); } catch (e) { /* ignore */ }
    try { window.postMessage(message, "*"); } catch (e) { /* ignore */ }
    try {
      if (window.opener && window.opener !== window) window.opener.postMessage(message, "*");
    } catch (e) { /* ignore */ }
  }

  function observeBody(url, response) {
    var operation = operationFromUrl(url);
    if (!operation || !response || typeof response.clone !== "function") return;
    try {
      response.clone().json().then(function (body) {
        publish(operation, body);
      }).catch(function () { /* the page still owns the original response */ });
    } catch (e) { /* ignore */ }
  }

  var originalFetch = window.fetch;
  if (typeof originalFetch === "function") {
    window.fetch = function () {
      var args = arguments;
      var input = args[0];
      var url = typeof input === "string" ? input : (input && input.url) || "";
      return originalFetch.apply(this, args).then(function (response) {
        observeBody(url, response);
        return response;
      });
    };
  }

  var xhrOpen = XMLHttpRequest.prototype.open;
  var xhrSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__xvtGraphqlUrl = url;
    return xhrOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function () {
    var xhr = this;
    xhr.addEventListener("load", function () {
      var operation = operationFromUrl(xhr.__xvtGraphqlUrl || "");
      if (!operation) return;
      try {
        var body = xhr.responseType === "json" ? xhr.response : JSON.parse(xhr.responseText || "null");
        publish(operation, body);
      } catch (e) { /* ignore */ }
    });
    return xhrSend.apply(this, arguments);
  };
})();
