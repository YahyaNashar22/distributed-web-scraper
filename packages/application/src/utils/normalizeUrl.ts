export function normalizeUrl(input: string, baseUrl?: string): string {
  const url = new URL(input, baseUrl);

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Unsupported URL protocol");
  }

  if (url.username || url.password) {
    throw new Error("URL credentials are not allowed");
  }

  url.hash = "";

  return url.toString();
}
