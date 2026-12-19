import { registerHooks } from "node:module";
import { existsSync } from "node:fs";

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "@nelyohealth/database" &&
        context.parentURL?.endsWith("/synthetic-identity-review-service.ts")) {
      return next(new URL("../../packages/database/src/synthetic-identity-review-repository.ts", import.meta.url).href, context);
    }
    if (specifier.startsWith(".") && specifier.endsWith(".js") && context.parentURL?.endsWith(".ts")) {
      const candidate = new URL(specifier.slice(0, -3) + ".ts", context.parentURL);
      if (existsSync(candidate)) return next(candidate.href, context);
    }
    return next(specifier, context);
  }
});
