import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { useAuthReady } from "./useAuthReady";
function SecureForm() {
  const ready = useAuthReady();
  return (
    <form method="post">
      <fieldset disabled={!ready}>
        <button disabled={!ready}>Submit</button>
      </fieldset>
    </form>
  );
}
it("server rendering disables credential input and submits only by POST until hydration", () => {
  const markup = renderToStaticMarkup(<SecureForm />);
  expect(markup).toContain('method="post"');
  expect(markup).toContain('<fieldset disabled="">');
  expect(markup).toContain('<button disabled="">');
});
