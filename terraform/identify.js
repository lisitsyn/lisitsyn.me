function handler(event) {
  var headers = event.request.headers;
  function viewer(name) {
    var header = headers["cloudfront-viewer-" + name];
    if (!header || !header.value) return null;
    try {
      return decodeURIComponent(header.value);
    } catch (e) {
      return header.value;
    }
  }
  return {
    statusCode: 200,
    statusDescription: "OK",
    headers: {
      "content-type": { value: "application/json" },
      "cache-control": { value: "no-store" },
      "x-robots-tag": { value: "noindex, nofollow" },
    },
    body: {
      encoding: "text",
      data: JSON.stringify({ city: viewer("city"), region: viewer("country-region-name"), country: viewer("country") }),
    },
  };
}
