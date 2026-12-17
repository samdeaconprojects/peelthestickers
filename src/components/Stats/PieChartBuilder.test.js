import React from "react";
import { render, fireEvent } from "@testing-library/react";
import PieChartBuilder from "./PieChartBuilder";

const data = [
  { label: "333", value: 6, solves: [] },
  { label: "222", value: 3, solves: [] },
];

describe("PieChartBuilder slice clicks", () => {
  it("runs the slice action without also clicking the card around it", () => {
    const onSliceClick = jest.fn();
    const onCardClick = jest.fn();
    const { container } = render(
      <div onClick={onCardClick}>
        <PieChartBuilder data={data} interactive onSliceClick={onSliceClick} />
      </div>
    );
    const slice = container.querySelector("svg path[d]");
    expect(slice).not.toBeNull();
    fireEvent.click(slice);
    expect(onSliceClick).toHaveBeenCalledTimes(1);
    expect(onCardClick).not.toHaveBeenCalled();
  });
});
