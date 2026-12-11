import { afterEach, describe, expect, it, vi } from "vitest";
import { veniceModels } from "@/lib/venice/client";
import { DEFAULT_COVER_IMAGE_MODEL, DEFAULT_IMAGE_FALLBACK_EDIT_MODEL, DEFAULT_IMAGE_FALLBACK_MODEL } from "@/lib/ai/models";
import { guidedAvatarCostUsd } from "@/lib/guided/estimate";
import { imageCostUsd } from "@/lib/ai/estimate";

// Modelos de imagem (dez/2026): família Seedream em tudo (capa, avatares, cena, modo ouvir, íntimas), Qwen só de reserva.
// Os envs continuam como override.
describe("modelos de imagem padrão: Seedream em tudo, Qwen só de reserva", () => {
  afterEach(() => vi.unstubAllEnvs());
  const clear = () => {
    for (const k of ["VENICE_IMAGE_MODEL", "VENICE_SCENE_IMAGE_MODEL", "VENICE_INTIMATE_EDIT_MODEL", "VENICE_INTIMATE_IMAGE_MODEL", "VENICE_IMAGE_FALLBACK_MODEL", "VENICE_IMAGE_FALLBACK_EDIT_MODEL"]) vi.stubEnv(k, "");
  };

  it("nenhum caminho padrão usa flux-2-pro", () => {
    clear();
    const chosen = [veniceModels.image(), veniceModels.sceneImage(), veniceModels.intimateImage(), veniceModels.intimateEdit(1), veniceModels.intimateEdit(2), veniceModels.intimateEdit(3), veniceModels.imageFallback(), veniceModels.imageFallbackEdit()];
    for (const m of chosen) expect(m).not.toMatch(/flux/i);
    expect(DEFAULT_COVER_IMAGE_MODEL).toBe("seedream-v5-5");
  });

  it("capa, avatares, cena e íntimas partem de Seedream; a reserva é o Qwen Image 3 Pro", () => {
    clear();
    expect(veniceModels.image()).toBe("seedream-v5-5");
    expect(veniceModels.sceneImage()).toBe("seedream-v5-5");
    expect(veniceModels.intimateImage()).toBe("seedream-v5-5");
    for (const n of [1, 2, 3]) expect(veniceModels.intimateEdit(n)).toMatch(/^seedream-/);
    expect(veniceModels.imageFallback()).toBe(DEFAULT_IMAGE_FALLBACK_MODEL);
    expect(veniceModels.imageFallbackEdit()).toBe(DEFAULT_IMAGE_FALLBACK_EDIT_MODEL);
    expect(veniceModels.imageFallback()).toMatch(/^qwen-image-3-pro/);
  });

  it("os envs continuam como override (VENICE_IMAGE_MODEL fixa o modelo de capa e avatares)", () => {
    vi.stubEnv("VENICE_IMAGE_MODEL", "flux-2-pro");
    vi.stubEnv("VENICE_SCENE_IMAGE_MODEL", "seedream-v4");
    expect(veniceModels.image()).toBe("flux-2-pro");
    expect(veniceModels.sceneImage()).toBe("seedream-v4");
  });

  it("estimativa do avatar da narradora (Prazer Guiado) acompanha o modelo novo", () => {
    expect(guidedAvatarCostUsd()).toBeCloseTo(imageCostUsd("seedream-v5-5", 2), 6);
  });
});
