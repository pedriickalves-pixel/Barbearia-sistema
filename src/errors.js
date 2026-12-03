export class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = "AppError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const naoEncontrado = (mensagem, detalhes) =>
  new AppError(404, "not_found", mensagem, detalhes);

export const conflito = (mensagem, detalhes) =>
  new AppError(409, "conflict", mensagem, detalhes);

export const invalido = (mensagem, detalhes) =>
  new AppError(422, "validation_error", mensagem, detalhes);

/** Valida com Zod e lança 422 com a lista de problemas. */
export function validar(schema, dados) {
  const resultado = schema.safeParse(dados);
  if (!resultado.success) {
    throw invalido(
      "Dados inválidos.",
      resultado.error.issues.map((i) => ({
        campo: i.path.join(".") || "(raiz)",
        mensagem: i.message,
      })),
    );
  }
  return resultado.data;
}
