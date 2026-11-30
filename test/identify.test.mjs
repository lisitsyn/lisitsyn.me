import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const source = readFileSync(new URL("../terraform/identify.js", import.meta.url), "utf8");
const handler = new Function(`${source}\nreturn handler;`)();

function identify(headers) {
  const event = { request: { headers: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k, { value: v }])) } };
  const response = handler(event);
  return { response, body: JSON.parse(response.body.data) };
}

test("/identify answers the viewer's city, region and country as JSON that is never cached or indexed", () => {
  const { response, body } = identify({
    "cloudfront-viewer-city": "London",
    "cloudfront-viewer-country-region-name": "England",
    "cloudfront-viewer-country": "GB",
  });
  assert.equal(response.statusCode, 200);
  assert.equal(response.headers["content-type"].value, "application/json");
  assert.equal(response.headers["cache-control"].value, "no-store");
  assert.equal(response.headers["x-robots-tag"].value, "noindex, nofollow");
  assert.deepEqual(body, { city: "London", region: "England", country: "GB" });
});

test("/identify decodes percent-encoded names", () => {
  assert.equal(identify({ "cloudfront-viewer-city": "S%C3%A3o%20Paulo" }).body.city, "São Paulo");
});

test("/identify keeps a name that is not valid percent-encoding", () => {
  assert.equal(identify({ "cloudfront-viewer-city": "100%" }).body.city, "100%");
});

test("/identify answers null for what CloudFront does not know", () => {
  assert.deepEqual(identify({ "cloudfront-viewer-country": "SG" }).body, { city: null, region: null, country: "SG" });
});
