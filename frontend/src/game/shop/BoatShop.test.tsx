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
});
