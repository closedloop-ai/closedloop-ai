import { useNavigation } from "@repo/navigation/use-navigation";
import { useSearchParamsValue } from "@repo/navigation/use-search-params-value";
import { composeStory } from "@storybook/react";
import { screen } from "@testing-library/react";
import { useEffect } from "react";
import { describe, expect, it } from "vitest";

const LEAKED_PARAM = "previewResetProbe";
const LEAKED_VALUE = "leaked";
const NO_VALUE = "none";

describe("preview navigation reset", () => {
  it("starts each story at a clean URL after a story wrote a query", async () => {
    await WritesQuery.run();
    await ReadsQuery.run();

    expect(screen.getByTestId("probe-value")).toHaveTextContent(NO_VALUE);
  });
});

function QueryWriter() {
  const navigation = useNavigation();
  useEffect(() => {
    navigation.navigate(`/?${LEAKED_PARAM}=${LEAKED_VALUE}`);
  }, [navigation]);
  return null;
}

function QueryReader() {
  const search = useSearchParamsValue();
  return (
    <output data-testid="probe-value">
      {search.get(LEAKED_PARAM) ?? NO_VALUE}
    </output>
  );
}

const META = { title: "Tests/Preview navigation reset" };
const WritesQuery = composeStory({ render: () => <QueryWriter /> }, META);
const ReadsQuery = composeStory({ render: () => <QueryReader /> }, META);
