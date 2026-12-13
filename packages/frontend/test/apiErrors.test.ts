import { describe, expect, it } from "vitest";
import handler from "../../backend/src/handlers/api.ts?raw";
import { describeError, describeFailedRun, describeHttpError } from "../src/lib/apiErrors";

const body = (error: string) => JSON.stringify({ error });

describe("API errors", () => {
  it("translates every message the API handler can send", () => {
    const messages = [...handler.matchAll(/error: "([^"]+)"/g)].map((m) => m[1]!);
    expect(messages.length).toBeGreaterThan(5);
    for (const message of messages) {
      expect(describeHttpError(400, body(message)), message).not.toContain("La API rechazó la solicitud");
    }
    // The two FAILED reasons are built in a variable rather than a literal `error:`.
    for (const message of [...handler.matchAll(/"(Analysis failed[^"]*)"/g)].map((m) => m[1]!)) {
      expect(describeFailedRun(message), message).toMatch(/^El análisis falló/);
    }
  });

  it("never shows a raw body", () => {
    expect(describeHttpError(429, body("Daily analysis limit reached. Try again tomorrow."))).toBe(
      "Se alcanzó el límite diario de análisis. El cupo se renueva a las 00:00 UTC. (HTTP 429)",
    );
    // API Gateway throttling and crashes answer with `message`, not `error`.
    expect(describeHttpError(429, '{"message":"Too Many Requests"}')).toMatch(/^Demasiadas solicitudes/);
    expect(describeHttpError(500, '{"message":"Internal Server Error"}')).toMatch(/error interno/);
    for (const raw of ["<html>Bad Gateway</html>", "", "null", body("something new")]) {
      expect(describeHttpError(502, raw)).toBe("La API tuvo un error interno. Reintentá en unos segundos. (HTTP 502)");
    }
    expect(describeFailedRun("something new")).toMatch(/^El análisis falló/);
  });

  it("rewrites browser and validation errors", () => {
    expect(describeError(new TypeError("Failed to fetch"))).toMatch(/No se pudo conectar/);
    expect(describeError(new SyntaxError("Unexpected token <"))).toMatch(/formato esperado/);
    expect(describeError(Object.assign(new Error('[{"code":"too_big"}]'), { name: "ZodError" }))).toMatch(/formato esperado/);
    expect(describeError(new Error("El archivo está vacío."))).toBe("El archivo está vacío.");
  });
});
