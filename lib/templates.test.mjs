import { expect } from "@esm-bundle/chai";
import { html, render } from "lit";
import { discountTemplate, when } from "./templates.mjs";

describe("directive 'when'", () => {
  describe("given `false` condition", () => {
    it("should not render anything", async () => {
      const container = document.createElement("div");
      const content = "CONTENT";
      render(html`${when(false, () => content)}`, container);
      expect(container.innerHTML).to.not.contain(content);
    });
  });
  describe("given `true` condition", () => {
    it("should render content", async () => {
      const container = document.createElement("div");
      const content = "CONTENT";
      render(html`${when(true, () => content)}`, container);
      expect(container.innerHTML).to.contain(content);
    });
  });
});

describe("discountTemplate label", () => {
  const label = (realDiscount, claimedDiscount) => {
    const container = document.createElement("div");
    render(discountTemplate({ realDiscount, claimedDiscount, type: "eu-minimum" }), container);
    return container.querySelector("a").textContent.trim();
  };

  it("agrees with the shop's discount", () => {
    expect(label(0.2, 0.2)).to.equal("Na slevě se shodneme");
  });
  it("says the price went up when the shop's original price is below the current one (#3745)", () => {
    expect(label(-0.25, -0.25)).to.equal("Podle nás zdraženo");
  });
  it("says there is no discount when neither side has one", () => {
    expect(label(0, 0)).to.equal("Podle nás bez slevy");
  });
  it("shows our discount when it differs from the shop's", () => {
    expect(label(0.1, 0.3)).to.equal("Podle nás sleva");
  });
});
