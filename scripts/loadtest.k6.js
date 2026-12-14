import http from "k6/http";
import { check, sleep } from "k6";

const BASE_URL = (__ENV.BASE_URL || "http://127.0.0.1:18082").replace(/\/$/, "");
const USERNAME = __ENV.LOADTEST_USERNAME || "admin";
const PASSWORD = __ENV.LOADTEST_PASSWORD || "Admin#2026";

export const options = {
  vus: Number(__ENV.VUS || 5),
  duration: __ENV.DURATION || "10s",
  thresholds: {
    http_req_failed: ["rate<0.02"],
    http_req_duration: ["p(95)<800"],
    checks: ["rate>0.98"],
  },
};

export function setup() {
  const response = http.post(
    `${BASE_URL}/api/v1/auth/login`,
    JSON.stringify({ login: USERNAME, password: PASSWORD }),
    { headers: { "Content-Type": "application/json" } },
  );
  check(response, { "login status 200": (res) => res.status === 200 });
  if (response.status !== 200) {
    throw new Error(`load test login failed: ${response.status} ${response.body}`);
  }
  return { token: response.json("token") };
}

export default function run(data) {
  const authHeaders = {
    headers: { Authorization: `Bearer ${data.token}` },
  };

  const health = http.get(`${BASE_URL}/health`);
  check(health, { "health status 200": (res) => res.status === 200 });

  const orders = http.get(`${BASE_URL}/api/v1/orders?page=1&pageSize=20`, authHeaders);
  check(orders, {
    "orders status 200": (res) => res.status === 200,
    "orders returns items": (res) => Array.isArray(res.json("items")),
  });

  const waybills = http.get(`${BASE_URL}/api/v1/waybills`, authHeaders);
  check(waybills, {
    "waybills status 200": (res) => res.status === 200,
    "waybills returns items": (res) => Array.isArray(res.json("items")),
  });

  const reporting = http.get(
    `${BASE_URL}/api/v1/reporting/summary?from=2026-01-01&to=2026-12-31&groupBy=customer`,
    authHeaders,
  );
  check(reporting, { "reporting status 200": (res) => res.status === 200 });

  sleep(0.2);
}
