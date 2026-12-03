import React, { useId } from "react";
import ptsLogo from "../../assets/LogoStrokeWide.svg";

const STATUS_COLOR_PRESETS = {
  refreshed: {
    success: "#2EC4B6",
    error: "#F64258",
  },
  legacy: {
    success: "#2EC463",
    error: "#FB596D",
  },
};

const LETTERS = [
  {
    key: "p",
    baseColor: "#FFB044",
    fillPath:
      "M13.8666 23.5648L31.118 20.8478L47.2353 123.186L29.9839 125.903L13.8666 23.5648ZM26.495 37.1576L24.1004 21.953L44.7144 18.7065C52.1217 17.54 58.7617 17.8427 64.6342 19.6146C70.5888 21.2738 75.4529 24.2533 79.2265 28.5533C82.9847 32.7558 85.378 38.1221 86.4064 44.6523C87.4349 51.1825 86.8145 57.0734 84.5452 62.325C82.2759 67.5767 78.5707 71.9558 73.4296 75.4623C68.3707 78.856 62.1375 81.1361 54.7301 82.3027L34.1162 85.5492L31.7216 70.3446L52.3356 67.0981C58.2809 66.1618 62.8342 63.9964 65.9952 60.6019C69.1563 57.2075 70.3071 52.7812 69.4475 47.3232C68.5879 41.8651 66.1401 38.0555 62.1041 35.8945C58.0527 33.6359 53.0543 32.9748 47.1089 33.9111L26.495 37.1576Z",
    fluidBox: { x: 13, y: 19, width: 74, height: 106 },
  },
  {
    key: "t",
    baseColor: "#50B6FF",
    fillPath:
      "M76.7288 115.033L70.4071 100.192L136.855 71.8891L143.176 86.7308L117.986 97.4603L152.262 177.933L136.059 184.834L101.783 104.362L76.7288 115.033Z",
    fluidBox: { x: 70, y: 72, width: 82, height: 114 },
  },
  {
    key: "s",
    baseColor: "#2EC4B6",
    fillPath:
      "M168.705 195.035C170.333 199.286 172.176 203.123 174.234 206.543C176.405 209.882 178.92 212.625 181.778 214.773C184.651 216.824 188.037 218.156 191.935 218.77C196.614 219.507 200.614 218.838 203.938 216.765C207.261 214.691 209.237 211.656 209.866 207.66C210.465 203.859 210.015 200.692 208.516 198.158C207.032 195.528 204.757 193.171 201.688 191.09C198.733 188.927 195.234 186.727 191.191 184.493C188.795 183.216 186.153 181.602 183.264 179.648C180.391 177.598 177.717 175.229 175.244 172.542C172.786 169.758 170.892 166.563 169.562 162.958C168.247 159.255 167.966 155.015 168.718 150.239C169.578 144.781 171.743 140.228 175.214 136.58C178.701 132.834 183.009 130.216 188.137 128.727C193.379 127.155 199.07 126.853 205.21 127.82C211.253 128.771 216.348 130.672 220.493 133.523C224.639 136.373 227.962 139.693 230.461 143.483C233.058 147.288 234.95 151.131 236.136 155.014L220.858 160.698C219.99 157.965 218.75 155.372 217.139 152.921C215.542 150.372 213.528 148.257 211.096 146.576C208.777 144.812 205.912 143.662 202.5 143.124C197.725 142.372 194.039 142.941 191.445 144.829C188.865 146.62 187.345 148.978 186.885 151.902C186.47 154.533 186.874 157.044 188.096 159.434C189.43 161.742 191.657 164.09 194.777 166.479C197.897 168.868 202.032 171.467 207.183 174.276C210.036 175.824 212.842 177.665 215.603 179.797C218.461 181.945 220.957 184.486 223.092 187.419C225.242 190.255 226.788 193.445 227.728 196.989C228.765 200.548 228.931 204.57 228.225 209.053C227.473 213.829 225.871 217.972 223.421 221.481C220.971 224.991 217.93 227.808 214.299 229.933C210.684 231.96 206.722 233.334 202.413 234.054C198.187 234.887 193.881 234.958 189.495 234.267C183.452 233.315 178.032 231.263 173.235 228.11C168.55 224.875 164.622 220.961 161.45 216.366C158.278 211.771 155.94 206.958 154.435 201.927L168.705 195.035Z",
    fluidBox: { x: 154, y: 128, width: 82, height: 108 },
  },
];

function makeWavePath(x, y, width, height) {
  const left = x - 8;
  const right = x + width + 8;
  const top = y + height * 0.42;
  const bottom = y + height + 26;
  const step = (right - left) / 4;

  return [
    `M ${left} ${bottom}`,
    `L ${left} ${top}`,
    `C ${left + step * 0.5} ${top - 10}, ${left + step * 0.5} ${top + 12}, ${left + step} ${top + 4}`,
    `S ${left + step * 1.5} ${top - 8}, ${left + step * 2} ${top + 3}`,
    `S ${left + step * 2.5} ${top + 14}, ${left + step * 3} ${top + 2}`,
    `S ${left + step * 3.5} ${top - 8}, ${right} ${top + 5}`,
    `L ${right} ${bottom}`,
    "Z",
  ].join(" ");
}

export default function PTSStatusLogo({ status, offline = false }) {
  const phase = status?.phase || "idle";
  const label =
    status?.op || (offline ? "Offline - solves are saving on this device" : "PTS");
  const ids = useId().replace(/:/g, "");
  const isLoading = phase === "loading";
  const isSuccess = phase === "success";
  const isError = phase === "error";
  const colorPreset =
    STATUS_COLOR_PRESETS[status?.colorVariant] || STATUS_COLOR_PRESETS.refreshed;
  const successColor = status?.successColor || colorPreset.success;
  const errorColor = status?.errorColor || colorPreset.error;
  const flashColor = isSuccess ? successColor : isError ? errorColor : null;

  return (
    <span
      className={`pts-status-logo${isLoading ? " is-loading" : ""}${isSuccess ? " is-success" : ""}${isError ? " is-error" : ""}${offline ? " is-offline" : ""}`}
      title={label}
      aria-label={label}
    >
      <img src={ptsLogo} alt="PTS logo" className="pts-status-logo__base" />

      <svg
        className="pts-status-logo__overlay"
        viewBox="0 0 251 251"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <defs>
          {LETTERS.map((letter) => (
            <clipPath id={`${ids}-${letter.key}-clip`} key={letter.key}>
              <path d={letter.fillPath} />
            </clipPath>
          ))}
        </defs>

        {LETTERS.map((letter) => {
          const wavePath = makeWavePath(
            letter.fluidBox.x,
            letter.fluidBox.y,
            letter.fluidBox.width,
            letter.fluidBox.height
          );
          const liquidColor = flashColor || letter.baseColor;

          return (
            <g
              key={letter.key}
              clipPath={`url(#${ids}-${letter.key}-clip)`}
              className="pts-status-logo__liquid-clip"
            >
              <g className="pts-status-logo__liquid">
                <rect
                  x={letter.fluidBox.x - 10}
                  y={letter.fluidBox.y + 10}
                  width={letter.fluidBox.width + 20}
                  height={letter.fluidBox.height + 30}
                  fill={liquidColor}
                  opacity="0.68"
                />
                <path
                  d={wavePath}
                  fill="rgba(255,255,255,0.36)"
                  className="pts-status-logo__wave"
                />
                <path
                  d={wavePath}
                  fill={liquidColor}
                  opacity="0.78"
                  className="pts-status-logo__wave pts-status-logo__wave--color"
                />
              </g>
            </g>
          );
        })}
      </svg>

      <span
        className="pts-status-logo__flash"
        style={
          flashColor
            ? {
                backgroundColor: flashColor,
                WebkitMaskImage: `url(${ptsLogo})`,
                maskImage: `url(${ptsLogo})`,
              }
            : undefined
        }
      />
    </span>
  );
}
