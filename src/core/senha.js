import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

/**
 * Hash de senha com scrypt (nativo do Node, sem dependência binária).
 * Formato: scrypt$N$r$p$saltHex$hashHex
 */
const CUSTO = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const TAMANHO = 64;

export function hashSenha(senha) {
  const salt = randomBytes(16);
  const hash = scryptSync(String(senha), salt, TAMANHO, CUSTO);
  return `scrypt$${CUSTO.N}$${CUSTO.r}$${CUSTO.p}$${salt.toString("hex")}$${hash.toString("hex")}`;
}

export function conferirSenha(senha, armazenado) {
  try {
    const [algoritmo, n, r, p, saltHex, hashHex] = String(armazenado ?? "").split("$");
    if (algoritmo !== "scrypt") return false;
    const salt = Buffer.from(saltHex, "hex");
    const esperado = Buffer.from(hashHex, "hex");
    const teste = scryptSync(String(senha), salt, esperado.length, {
      N: Number(n),
      r: Number(r),
      p: Number(p),
      maxmem: CUSTO.maxmem,
    });
    return timingSafeEqual(teste, esperado);
  } catch {
    return false;
  }
}
