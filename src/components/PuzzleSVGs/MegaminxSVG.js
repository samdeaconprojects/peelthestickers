import React, { useEffect, useMemo, useRef } from "react";
import { ReactComponent as MegaminxArt } from "../../assets/MegaminxSVG.svg";
import { getMegaminxFaces } from "./megaminxFaces";
import { useSettings } from "../../contexts/SettingsContext";

// Twelve colours is more than the cube palette has, and its blue / green sit
// too close to light blue / lime, so the megaminx keeps its own scheme.
const MEGAMINX_COLORS = {
  white: "#FFFFFF",
  green: "#0E9F45",
  red: "#F64258",
  blue: "#1E5BFF",
  yellow: "#FFFF00",
  purple: "#A35CFF",
  lightblue: "#6FD0FF",
  cream: "#F3EFBB",
  pink: "#FF93A8",
  lime: "#9BE22D",
  orange: "#FF8930",
  gray: "#A8A8A8",
};

// The art is a 3D view of one face and its five neighbours, 11 paths per
// face in file order: top, centre, upper-left, upper-right, lower-left,
// lower-right. Each view says which model face sits in each block and which
// model sticker each path of a block shows; the back of a view is the puzzle
// flipped over forwards.
const F_STICKERS = [
  [2, 1, 3, 10, 0, 4, 9, 5, 8, 7, 6],
  [10, 1, 2, 9, 0, 3, 8, 4, 7, 5, 6],
  [10, 1, 2, 9, 0, 3, 8, 4, 7, 5, 6],
  [10, 1, 2, 9, 0, 3, 8, 4, 7, 5, 6],
  [6, 7, 8, 5, 0, 9, 4, 10, 3, 1, 2],
  [4, 5, 6, 3, 0, 7, 2, 8, 1, 9, 10],
];
const U_STICKERS = [
  [6, 5, 7, 4, 0, 8, 3, 9, 2, 1, 10],
  [6, 7, 8, 5, 0, 9, 4, 10, 3, 1, 2],
  [8, 9, 10, 7, 0, 1, 6, 2, 5, 3, 4],
  [2, 3, 4, 1, 0, 5, 10, 6, 9, 7, 8],
  [10, 1, 2, 9, 0, 3, 8, 4, 7, 5, 6],
  [10, 1, 2, 9, 0, 3, 8, 4, 7, 5, 6],
];

const VIEWS = {
  // F centre, U on top, L / R upper sides, the two faces below F.
  // Back: the face opposite F, D on top.
  front: {
    rotate: false,
    front: { blocks: [0, 1, 5, 2, 6, 7], stickers: F_STICKERS },
    back: { blocks: [11, 9, 10, 8, 4, 3], stickers: F_STICKERS },
  },
  // U centre with F below it, R right, L left (the art is turned 180deg so
  // its top block sits under the centre). Back: D centre with the face
  // opposite F below it.
  top: {
    rotate: true,
    front: { blocks: [1, 0, 2, 5, 3, 4], stickers: U_STICKERS },
    back: { blocks: [9, 11, 8, 10, 7, 6], stickers: U_STICKERS },
  },
};

export default function MegaminxSVG({
  scramble = "",
  size = 45,
  showFront = true,
}) {
  const containerRef = useRef(null);
  const settingsCtx = useSettings();
  const view = VIEWS[settingsCtx?.settings?.megaminxSvgView] || VIEWS.front;
  const faces = useMemo(() => getMegaminxFaces(scramble), [scramble]);

  useEffect(() => {
    const svg = containerRef.current?.querySelector("svg");
    if (!svg) return;
    const paths = svg.querySelectorAll("path");
    if (paths.length < 66) return;

    const { blocks, stickers } = showFront ? view.front : view.back;
    blocks.forEach((faceIdx, block) => {
      stickers[block].forEach((sticker, i) => {
        const fill = MEGAMINX_COLORS[faces[faceIdx][sticker]];
        if (fill) paths[block * 11 + i].setAttribute("fill", fill);
      });
    });
  }, [faces, showFront, view]);

  // Tune this multiplier to taste for your HUD size
  const px = Math.round(size * 3.6);

  return (
    <div
      ref={containerRef}
      style={{
        width: px,
        height: px,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        overflow: "visible",
        transform: view.rotate ? "rotate(180deg)" : undefined,
        // IMPORTANT: prevents clicks on the SVG from triggering anything underneath
        pointerEvents: "none",
      }}
    >
      <MegaminxArt
        width="100%"
        height="100%"
        style={{ display: "block" }}
        preserveAspectRatio="xMidYMid meet"
      />
    </div>
  );
}
