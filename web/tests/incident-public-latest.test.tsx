import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { IncidentList } from "../src/features/incident-list";
import "../src/i18n";

const original = {
  id: 1,
  title: "Server notice",
  description: "Original body marker",
  component: "OpenAI",
  status: "monitoring",
  severity: "warning",
  created_at: 1,
  updated_at: 3,
};
const withUpdate = {
  ...original,
  latest_update: {
    id: 2,
    incident_id: 1,
    status: "monitoring",
    message: "Latest body marker",
    created_at: 3,
  },
};
const render = (publicView: boolean, incident = withUpdate) =>
  renderToStaticMarkup(
    <IncidentList
      publicView={publicView}
      incidents={[incident]}
      loading={false}
      refreshing={false}
      error={false}
      onRetry={() => {}}
    />,
  );
describe("public incident latest description", () => {
  it("shows the latest saved update instead of the superseded initial body", () => {
    const html = render(true);
    expect(html).toContain("Latest body marker");
    expect(html).not.toContain("Original body marker");
  });
  it("keeps the original body when an older response has no saved update", () => {
    const html = renderToStaticMarkup(
      <IncidentList
        publicView
        incidents={[original]}
        loading={false}
        refreshing={false}
        error={false}
        onRetry={() => {}}
      />,
    );
    expect(html).toContain("Original body marker");
  });
  it("preserves the original description in the legacy administrative list", () => {
    expect(render(false)).toContain("Original body marker");
  });
});
