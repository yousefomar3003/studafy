import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
// eslint-disable-next-line import-x/no-unresolved -- "bun:test" is a virtual Bun built-in with no resolvable file path
import { afterEach, describe, expect, test } from "bun:test";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";

import { SCROLL_ROOT_ATTR, useScrolled } from "./use-scrolled";

function Header() {
  return <p data-testid="header" data-scrolled={useScrolled()} />;
}

function Scrolling() {
  return (
    <div data-testid="region" {...{ [SCROLL_ROOT_ATTR]: "" }}>
      <Link to="/account">Account</Link>
    </div>
  );
}

describe("useScrolled", () => {
  afterEach(cleanup);

  test("leaving a scrolled region for another page resets the header", () => {
    render(
      <MemoryRouter initialEntries={["/portal"]}>
        <Header />
        <Routes>
          <Route path="/portal" element={<Scrolling />} />
          <Route path="/account" element={<p>Account page</p>} />
        </Routes>
      </MemoryRouter>,
    );
    const region = screen.getByTestId("region");
    Object.defineProperty(region, "scrollTop", { value: 400, configurable: true });
    fireEvent.scroll(region);
    expect(screen.getByTestId("header").getAttribute("data-scrolled")).toBe("true");

    act(() => {
      fireEvent.click(screen.getByRole("link", { name: "Account" }));
    });
    expect(screen.getByText("Account page")).toBeTruthy();
    expect(screen.getByTestId("header").getAttribute("data-scrolled")).toBe("false");
  });
});
