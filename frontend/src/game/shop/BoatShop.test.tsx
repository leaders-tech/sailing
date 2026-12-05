/*
Unit tests for the boat shop cards: prices, owned and chosen boats, and the buy button.
Edit this file when the shop layout changes. Copy it for another start-screen panel test.
*/

import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { YACHTS } from "../sim/yachts";
import { BoatShop } from "./BoatShop";

describe("BoatShop", () => {
  it("shows every boat as free and lets the player sail any of them without buying", () => {
    const onBuy = vi.fn();
    const onSelect = vi.fn();
    render(<BoatShop wallet={{ coins: 0, owned: ["cruiser25"], selected: "cruiser25" }} error="" onBuy={onBuy} onSelect={onSelect} />);
    expect(screen.getAllByRole("article")).toHaveLength(YACHTS.length);
    expect(screen.getAllByText("Free")).toHaveLength(YACHTS.length);
    expect(within(screen.getByTestId("boat-cruiser25")).getByText("Your boat")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Buy|Need/ })).not.toBeInTheDocument();
    fireEvent.click(within(screen.getByTestId("boat-cat20")).getByRole("button", { name: "Sail this boat" }));
    expect(onSelect).toHaveBeenCalledWith("cat20");
    expect(onBuy).not.toHaveBeenCalled();
    expect(within(screen.getByTestId("boat-cat20")).getByRole("img", { name: "Cat 20 drawing" })).toBeInTheDocument();
  });

  it("lists the Sprint 20 sportboat with its own drawing", () => {
    const onSelect = vi.fn();
    render(<BoatShop wallet={{ coins: 0, owned: ["cruiser25"], selected: "cruiser25" }} error="" onBuy={vi.fn()} onSelect={onSelect} />);
    const card = within(screen.getByTestId("boat-sprint20"));
    expect(card.getByText("Sprint 20")).toBeInTheDocument();
    expect(card.getByRole("img", { name: "Sprint 20 drawing" })).toBeInTheDocument();
    fireEvent.click(card.getByRole("button", { name: "Sail this boat" }));
    expect(onSelect).toHaveBeenCalledWith("sprint20");
  });

  it("lists the Wave Rider board with its own drawing", () => {
    const onSelect = vi.fn();
    render(<BoatShop wallet={{ coins: 0, owned: ["cruiser25"], selected: "cruiser25" }} error="" onBuy={vi.fn()} onSelect={onSelect} />);
    const card = within(screen.getByTestId("boat-waverider"));
    expect(card.getByText("Wave Rider")).toBeInTheDocument();
    expect(card.getByRole("img", { name: "Wave Rider drawing" })).toBeInTheDocument();
    fireEvent.click(card.getByRole("button", { name: "Sail this boat" }));
    expect(onSelect).toHaveBeenCalledWith("waverider");
  });

  it("lets the player pick hull and sail colours", () => {
    const onColors = vi.fn();
    render(
      <BoatShop
        wallet={{ coins: 0, owned: ["cruiser25"], selected: "cruiser25" }}
        error=""
        onBuy={vi.fn()}
        onSelect={vi.fn()}
        colors={{ hull: "#c23b3b", sail: null }}
        onColors={onColors}
      />,
    );
    expect(screen.getByRole("button", { name: "Hull Red" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Sails own colour" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Sails Blue" }));
    expect(onColors).toHaveBeenCalledWith({ hull: "#c23b3b", sail: "#3f6fb8" });
    fireEvent.click(screen.getByRole("button", { name: "Hull own colour" }));
    expect(onColors).toHaveBeenLastCalledWith({ hull: null, sail: null });
  });
});
