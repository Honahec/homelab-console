import { api } from "@/lib/api";

export async function actionSecrets(...values: string[]) {
  const [keys, { default: sodium }] = await Promise.all([
    api<{ keyId: string; publicKey: string }>("hosts/encryption-key"),
    import("libsodium-wrappers"),
  ]);
  await sodium.ready;
  const key = sodium.from_base64(keys.publicKey, sodium.base64_variants.ORIGINAL);
  return values.map((value) => ({
    keyId: keys.keyId,
    ciphertext: sodium.to_base64(
      sodium.crypto_box_seal(value, key),
      sodium.base64_variants.ORIGINAL,
    ),
  }));
}

export async function encryptEnvironment(recipient: string, request: object) {
  return sealEnvironment(recipient, { ...request, expiresAt: Math.floor(Date.now() / 1000) + 900 });
}

export async function sealEnvironment(recipient: string, request: object) {
  const { Encrypter, armor } = await import("age-encryption");
  const encrypter = new Encrypter();
  encrypter.addRecipient(recipient);
  return armor.encode(await encrypter.encrypt(JSON.stringify(request)));
}
