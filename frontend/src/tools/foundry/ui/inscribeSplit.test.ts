import { describe, expect, it } from "vitest";
import { formatArgv, parseArgv } from "./argv";
import { firstLine, splitRequests } from "./inscribeSplit";

describe("splitRequests", () => {
  it("keeps a single block as one request", () => {
    expect(splitRequests("Add dark mode\nwith a toggle in settings")).toEqual(["Add dark mode\nwith a toggle in settings"]);
    expect(splitRequests("   ")).toEqual([]);
  });

  it("makes one item per top-level bullet, keeping indented continuation lines", () => {
    const text = "- Dark mode\n  with a toggle\n- Export to CSV\n* [ ] Fix the footer\n1. Numbered too";
    expect(splitRequests(text)).toEqual(["Dark mode\nwith a toggle", "Export to CSV", "Fix the footer", "Numbered too"]);
  });

  it("drops a heading or a lead-in line before the list", () => {
    expect(splitRequests("## Ideas\n- One\n- Two")).toEqual(["One", "Two"]);
    expect(splitRequests("Things to do:\n- One\n- Two")).toEqual(["One", "Two"]);
  });

  it("keeps another preamble as a request of its own", () => {
    expect(splitRequests("Make the app faster\n- One\n- Two")).toEqual(["Make the app faster", "One", "Two"]);
  });

  it("a lone bullet is just one request", () => {
    expect(splitRequests("- only one")).toEqual(["- only one"]);
  });

  it("splits paragraphs on blank lines when there is no list", () => {
    expect(splitRequests("First idea\nmore of it\n\n\nSecond idea\r\n\r\nThird")).toEqual(["First idea\nmore of it", "Second idea", "Third"]);
  });

  it("takes a title from the first line", () => {
    expect(firstLine("# Dark mode\nbody")).toBe("Dark mode");
  });
});

describe("argv", () => {
  it("splits a command line into arguments and respects quotes", () => {
    expect(parseArgv('go test ./... -run "My Test"')).toEqual(["go", "test", "./...", "-run", "My Test"]);
    expect(parseArgv("npm   run   deploy ")).toEqual(["npm", "run", "deploy"]);
    expect(parseArgv("")).toEqual([]);
    expect(parseArgv("echo ''")).toEqual(["echo", ""]);
  });
  it("leaves backslashes in unquoted Windows paths alone", () => {
    expect(parseArgv("C:\\tools\\deploy.cmd --prod")).toEqual(["C:\\tools\\deploy.cmd", "--prod"]);
  });
  it("round-trips through format", () => {
    for (const argv of [["a", "b c", "d\"e"], ["go", "test"], ["x", ""], ["C:\\Program Files\\app.exe", "--flag"]]) {
      expect(parseArgv(formatArgv(argv))).toEqual(argv);
    }
  });
});
