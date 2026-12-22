// A note that keeps the height of the longest of its texts, so that a slider
// changing it never resizes the drawing above.
export function SteadyNote({
  text,
  longest,
  testid,
}: {
  text: string;
  longest: string;
  testid: string;
}) {
  return (
    <div className="relief-steady">
      <p className="note" data-testid={testid}>
        {text}
      </p>
      <p className="note" aria-hidden="true">
        {longest}
      </p>
    </div>
  );
}
