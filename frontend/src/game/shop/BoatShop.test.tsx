/*
Unit tests for the boat shop cards: prices, owned and chosen boats, and the buy button.
Edit this file when the shop layout changes. Copy it for another start-screen panel test.
*/

import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { YACHTS } from "../sim/yachts";
import { BoatShop } from "./BoatShop";

describe("BoatShop", () => {
  it("shows every boat with its price and lets the player buy what they can afford", () => {
    const onBuy = vi.fn();
    const onSelect = vi.fn();
    render(<BoatShop wallet={{ coins: 400, owned: ["cruiser25", "skiff18"], selected: "cruiser25" }} error="" onBuy={onBuy} onSelect={onSelect} />);
    expect(screen.getAllByRole("article")).toHaveLength(YACHTS.length);
    expect(screen.getByTestId("coins")).toHaveTextContent("400 coins");
    expect(within(screen.getByTestId("boat-cruiser25")).getByText("Your boat")).toBeInTheDocument();
    fireEvent.click(within(screen.getByTestId("boat-skiff18")).getByRole("button", { name: "Sail this boat" }));
    expect(onSelect).toHaveBeenCalledWith("skiff18");
    fireEvent.click(within(screen.getByTestId("boat-sport20")).getByRole("button", { name: "Buy for 300" }));
    expect(onBuy).toHaveBeenCalledWith("sport20");
    expect(within(screen.getByTestId("boat-cat20")).getByRole("button", { name: "Need 800 more coins" })).toBeDisabled();
    expect(within(screen.getByTestId("boat-cat20")).getByRole("img", { name: "Cat 20 drawing" })).toBeInTheDocument();
  });
});
