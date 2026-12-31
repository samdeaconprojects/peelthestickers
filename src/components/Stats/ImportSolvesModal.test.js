import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import ImportSolvesModal from "./ImportSolvesModal";
import { DEFAULT_TAG_CONFIG } from "../TagBar/tagUtils";
import { getImportAllowance } from "../../services/importJobs";

jest.mock("../../services/importJobs");

const csTimer = JSON.stringify({
  session1: [[[0, 9310], "R U", "", 1500000000], [[0, 9000], "R U2", "", 1500000100]],
  session2: [[[0, 3000], "U", "", 1500000000]],
  session3: [[[0, 1000], "U2", "", 1500000000]],
  properties: {
    sessionData: JSON.stringify({
      1: { name: "Daily", opt: {} },
      2: { name: "Twos", opt: { scrType: "222so" } },
      3: { name: "PLL", opt: { scrType: "pll" } },
    }),
  },
});

const open = async (text, props = {}) => {
  const onImport = jest.fn(async () => {});
  const onClose = jest.fn();
  render(
    <ImportSolvesModal
      userID="u"
      event="333"
      sessionsList={[{ Event: "333", SessionID: "s1", SessionName: "Slow" }]}
      tagConfig={DEFAULT_TAG_CONFIG}
      onImport={onImport}
      onClose={onClose}
      {...props}
    />
  );
  fireEvent.click(screen.getByText("Paste text instead"));
  fireEvent.change(screen.getByLabelText("Pasted solves"), { target: { value: text } });
  fireEvent.click(screen.getByText("Read pasted text"));
  await screen.findByText("Where should they go?");
  return { onImport, onClose };
};
const rowOf = (name) => within(screen.getByRole("group", { name }));
const planOf = async (onImport) => {
  await waitFor(() => expect(onImport).toHaveBeenCalled());
  return onImport.mock.calls[0][0].plan;
};

beforeEach(() => getImportAllowance.mockResolvedValue({ used: 0, limit: 100000 }));

test("shows every csTimer session, with full solves going to Main and drills kept apart", async () => {
  const { onImport } = await open(csTimer);
  expect(rowOf("Daily").getByLabelText("Puzzle")).toHaveDisplayValue("3x3");
  expect(rowOf("Daily").getByLabelText("Session")).toHaveDisplayValue("Main");
  expect(rowOf("Twos").getByLabelText("Puzzle")).toHaveDisplayValue("2x2");
  expect(rowOf("PLL").getByLabelText("Session")).toHaveDisplayValue("New: PLL");
  fireEvent.click(screen.getByText("Import 4 solves"));
  const { choices } = await planOf(onImport);
  expect(Object.values(choices).map((c) => [c.event, c.destination])).toEqual([
    ["333", { sessionID: "main" }],
    ["222", { sessionID: "main" }],
    ["333", { name: "PLL" }],
  ]);
});

test("sends every session to its own with one click, and leaves out unticked ones", async () => {
  const { onImport } = await open(csTimer);
  fireEvent.click(screen.getByText("Keep sessions separate"));
  expect(rowOf("Daily").getByLabelText("Session")).toHaveDisplayValue("New: Daily");
  fireEvent.click(rowOf("Twos").getByRole("checkbox"));
  fireEvent.click(screen.getByText("Import 3 solves"));
  const { choices } = await planOf(onImport);
  expect(choices.session1.destination).toEqual({ name: "Daily" });
  expect(choices.session2.skip).toBe(true);
});

test("picks an existing session or a named new one", async () => {
  const { onImport } = await open(csTimer);
  fireEvent.change(rowOf("Daily").getByLabelText("Session"), { target: { value: "id:s1" } });
  fireEvent.change(rowOf("Twos").getByLabelText("Session"), { target: { value: "new" } });
  expect(screen.getByText("Import 4 solves")).toBeDisabled();
  fireEvent.change(screen.getByLabelText("New session name for Twos"), { target: { value: "Old 2x2" } });
  fireEvent.click(screen.getByText("Import 4 solves"));
  const { choices } = await planOf(onImport);
  expect(choices.session1.destination).toEqual({ sessionID: "s1" });
  expect(choices.session2.destination.name).toBe("Old 2x2");
});

test("adds tags to one session and to all of them", async () => {
  const { onImport } = await open(csTimer);
  const add = (label, tag, value) => {
    fireEvent.change(screen.getByLabelText(`${label}: tag`), { target: { value: tag } });
    fireEvent.change(screen.getByLabelText(`${label}: value`), { target: { value } });
    fireEvent.keyDown(screen.getByLabelText(`${label}: value`), { key: "Enter" });
  };
  // Cube models belong to a puzzle, so the shared tags leave them out here.
  expect(within(screen.getByLabelText("Tags for every solve: tag")).queryByText("Cube Model")).toBeNull();
  add("Tags for every solve", "TimerInput", "Stackmat Timer");
  fireEvent.click(rowOf("Daily").getByText("Tags"));
  add("Tags for Daily", "CubeModel", "GAN 12");
  expect(rowOf("Daily").getByText("Tags (1)")).toBeInTheDocument();
  fireEvent.click(screen.getByText("Import 4 solves"));
  const plan = await planOf(onImport);
  expect(plan.tags).toEqual({ TimerInput: "Stackmat Timer" });
  expect(plan.choices.session1.tags).toEqual({ CubeModel: "GAN 12" });
});

test("asks for a check when the file doesn't name the puzzle", async () => {
  await open("9.31 | hello\n8.00");
  expect(screen.getByText(/doesn't name the puzzle/)).toBeInTheDocument();
  expect(screen.getByText(/They'll be dated now/)).toBeInTheDocument();
  expect(screen.queryByRole("checkbox")).toBeNull();
});

test("won't start an import bigger than the account allows", async () => {
  getImportAllowance.mockResolvedValue({ used: 0, limit: 3 });
  await open(csTimer);
  await screen.findByText(/can import 3 solves in total/);
  expect(screen.getByText("Import 4 solves")).toBeDisabled();
  fireEvent.click(rowOf("Twos").getByRole("checkbox"));
  expect(screen.getByText("Import 3 solves")).toBeEnabled();
});

test("says what's wrong with text it can't read, and keeps choices when the upload fails", async () => {
  const onImport = jest.fn().mockRejectedValue(new Error("The upload stopped."));
  await open(csTimer, { onImport });
  fireEvent.click(rowOf("Twos").getByRole("checkbox"));
  fireEvent.click(screen.getByText("Import 3 solves"));
  expect(await screen.findByRole("alert")).toHaveTextContent("The upload stopped.");
  expect(rowOf("Twos").getByRole("checkbox")).not.toBeChecked();
  fireEvent.click(screen.getByText("Choose another"));
  fireEvent.click(screen.getByText("Paste text instead"));
  fireEvent.change(screen.getByLabelText("Pasted solves"), { target: { value: "nothing here" } });
  fireEvent.click(screen.getByText("Read pasted text"));
  expect(await screen.findByRole("alert")).toHaveTextContent("No solves found");
});
