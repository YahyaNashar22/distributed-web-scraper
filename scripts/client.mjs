import { config } from "dotenv";

config({
  path: process.env.ENV_FILE ?? new URL("../.env", import.meta.url),
  quiet: true,
});
export const baseUrl =
  process.env.API_URL ?? `http://localhost:${process.env.API_PORT ?? 3000}`;
let token;
export async function api(path, body) {
  const response = await fetch(baseUrl + path, {
    ...(body === undefined
      ? {}
      : { method: "POST", body: JSON.stringify(body) }),
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  const data = await response.json();
  if (!response.ok)
    throw new Error(`${path}: ${response.status} ${JSON.stringify(data)}`);
  return data;
}
export async function login() {
  token = (
    await api("/auth/login", {
      email: process.env.ADMIN_EMAIL,
      password: process.env.ADMIN_PASSWORD,
    })
  ).token;
}
