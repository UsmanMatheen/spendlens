const encode = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const decode = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function key(secret: string) {
  const bytes = decode(secret);
  if (bytes.length !== 32) throw new Error("TOKEN_KEY_CONFIGURATION");
  return crypto.subtle.importKey("raw", bytes, "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
}
export async function encryptToken(
  value: string,
  secret: string,
  owner: string,
) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(owner) },
    await key(secret),
    new TextEncoder().encode(value),
  );
  return `v1.${encode(iv)}.${encode(new Uint8Array(data))}`;
}
export async function decryptToken(
  value: string,
  secret: string,
  owner: string,
) {
  const [version, iv, data] = value.split(".");
  if (version !== "v1") throw new Error("TOKEN_FORMAT");
  const plain = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: decode(iv),
      additionalData: new TextEncoder().encode(owner),
    },
    await key(secret),
    decode(data),
  );
  return new TextDecoder().decode(plain);
}
