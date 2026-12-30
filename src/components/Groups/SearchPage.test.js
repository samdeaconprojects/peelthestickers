import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import SearchPage from "./SearchPage";

jest.mock("../Profile/NameTag", () => () => null);

const reply = (status, type, body) => ({
  ok: status < 400,
  status,
  headers: { get: () => type },
  json: async () => JSON.parse(body),
  text: async () => body,
});
const club = { id: "g1", name: "Bay Area Cubers", visibility: "public", memberCount: 3 };

test("a server error reads as words, nothing is left loading, and Try again recovers", async () => {
  global.fetch = jest.fn(async () => reply(404, "text/html", "<!DOCTYPE html>\n<pre>Cannot GET /api/search</pre>"));
  render(
    <MemoryRouter>
      <SearchPage />
    </MemoryRouter>
  );
  expect((await screen.findByRole("alert")).textContent).toMatch(/^The server couldn't do that \(error 404\)/);
  expect(document.body.textContent).not.toMatch(/DOCTYPE|Loading/);

  global.fetch = jest.fn(async (url) =>
    reply(200, "application/json", JSON.stringify(String(url).includes("/search") ? { people: [], clubs: [club] } : { clubs: [] }))
  );
  fireEvent.click(screen.getByText("Try again"));
  expect(await screen.findByText("Bay Area Cubers")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(await screen.findByText(/not in any groups yet/)).toBeTruthy();
});
