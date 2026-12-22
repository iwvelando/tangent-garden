import {
  cloneElement,
  createContext,
  useContext,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { isTiered, type Help } from "./help";

// The error a notebook shows under one of its fields: the field whose
// control has this id, or else whose label (topic) is this label. The
// field claims it while it can show it, and the notebook then shows it
// nowhere else. Touch reports the field whose control the reader changed,
// for errors that name no field.
export type FieldErrorTarget = {
  id?: string;
  label?: string;
  message: string;
  claim: (key: string, on: boolean) => void;
  touch: (label: string) => void;
};
export const FieldErrorContext = createContext<FieldErrorTarget | null>(null);

// Explanations stay out of the way until requested. A toggle, unlike a title
// tooltip, works on touch screens and keeps the text open while reading.
// Help reopens on its essentials: closing it folds its more away again.
export function useHelp() {
  const id = `${useId()}-help`;
  const [open, setOpen] = useState(false);
  const [more, setMore] = useState(false);
  return {
    id,
    open,
    more,
    toggle: () => {
      setOpen(!open);
      setMore(false);
    },
    toggleMore: () => setMore(!more),
  };
}

export function HelpToggle({
  topic,
  help,
}: {
  topic: string;
  help: ReturnType<typeof useHelp>;
}) {
  return (
    <button
      type="button"
      className="help-toggle"
      aria-label={`About ${topic}`}
      aria-expanded={help.open}
      aria-controls={help.id}
      onClick={help.toggle}
    >
      i
    </button>
  );
}

// A tiered help is one element, so a paired field's help keeps its single
// row of the pair's subgrid however much of it is shown.
export function HelpText({
  help,
  children,
}: {
  help: ReturnType<typeof useHelp>;
  children: Help;
}) {
  if (!isTiered(children))
    return (
      <p className="hint" id={help.id} hidden={!help.open}>
        {children}
      </p>
    );
  const more = `${help.id}-more`;
  return (
    <div className="hint" id={help.id} hidden={!help.open}>
      <p className="hint-brief">
        {children.brief}{" "}
        <button
          type="button"
          className="text-button help-more"
          aria-expanded={help.more}
          aria-controls={more}
          onClick={help.toggleMore}
        >
          {/* Both labels share one cell, so the toggle keeps the wider's
              width and never rewraps the essentials beside it. */}
          <span>{help.more ? "Show less" : "Show more"}</span>
          <span aria-hidden="true">
            {help.more ? "Show more" : "Show less"}
          </span>
        </button>
      </p>
      <p className="hint-more" id={more} hidden={!help.more}>
        {children.more}
      </p>
    </div>
  );
}

type FieldProps = {
  label: ReactNode;
  // Shown at the end of the label row, such as a slider's current value.
  value?: ReactNode;
  help?: Help;
  // A timeline can show its explanation beside the label, ahead of the slider.
  helpBeforeControl?: boolean;
  // Names the help toggle when the label is not plain text.
  topic?: string;
  className?: string;
  // Why its panel refused the value itself, such as a cut's offset out of
  // range. The notebook's error for this field, such as text that does not
  // parse, is shown in its place (#904).
  refusal?: string;
  children: ReactElement<{
    id?: string;
    "aria-describedby"?: string;
    "aria-invalid"?: boolean;
  }>;
};

// The error a control claims from its notebook: the one whose target is
// this control's id, or else its name. Without one, it shows its panel's own
// refusal, if any.
function useFieldError(id: string, name: string, refusal = "") {
  const target = useContext(FieldErrorContext);
  const own =
    !!target &&
    (target.id !== undefined
      ? target.id === id
      : !!name && target.label === name);
  const box = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);
  const claim = target?.claim;
  // Before paint, so the notebook never shows the error twice. A field
  // folded away in a closed section opens it to show the error.
  useLayoutEffect(() => {
    setShown(own);
    if (!own || !claim) return;
    for (
      let folded = box.current?.closest("details:not([open])");
      folded;
      folded = folded.parentElement?.closest("details:not([open])")
    )
      (folded as HTMLDetailsElement).open = true;
    claim(id, true);
    return () => claim(id, false);
  }, [own, claim, id]);
  const error = own ? (shown ? target!.message : "") : refusal;
  // An error just below a control at the edge of the screen, as one typed
  // into on a phone, is brought into view; one already in view stays put.
  const errorBox = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    if (error) errorBox.current?.scrollIntoView({ block: "nearest" });
  }, [error]);
  return { target, box, error, errorBox };
}

export function Field({
  label,
  value,
  help,
  helpBeforeControl = false,
  topic,
  className,
  refusal,
  children,
}: FieldProps) {
  const id = useId();
  const state = useHelp();
  const name = topic ?? (typeof label === "string" ? label : "");
  const { target, box, error, errorBox } = useFieldError(id, name, refusal);
  const described = [
    help && state.open ? state.id : "",
    error ? `${id}-error` : "",
  ].filter(Boolean);
  return (
    <div
      ref={box}
      className={className ? `field ${className}` : "field"}
      onChangeCapture={() => name && target?.touch(name)}
    >
      <div className="field-label">
        <label htmlFor={id}>{label}</label>
        {help && (
          <HelpToggle
            topic={topic ?? (typeof label === "string" ? label : "")}
            help={state}
          />
        )}
        {value !== undefined && <b>{value}</b>}
      </div>
      {help && helpBeforeControl && <HelpText help={state}>{help}</HelpText>}
      {cloneElement(children, {
        id,
        "aria-describedby": described.length ? described.join(" ") : undefined,
        ...(error && { "aria-invalid": true }),
      })}
      {error && (
        <p
          className="field-error"
          id={`${id}-error`}
          role="alert"
          ref={errorBox}
        >
          {error}
        </p>
      )}
      {help && !helpBeforeControl && <HelpText help={state}>{help}</HelpText>}
    </div>
  );
}

// An error no field shows: the notebook's one alert, after the study's
// controls. Like a field's error, it is brought into view when it appears,
// since the controls may end below the screen or the sidebar's scroll.
// A refused or stopped animation's error (`animation-error`) is the same:
// Play may sit at the foot of a phone's screen, with the error below it.
export function StudyError({
  message,
  className = "study-error",
}: {
  message: string;
  className?: string;
}) {
  const box = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    box.current?.scrollIntoView({ block: "nearest" });
  }, [message]);
  return (
    <p className={className} role="alert" ref={box}>
      {message}
    </p>
  );
}

// A checkbox in line with its help toggle, with its help beneath them. It
// claims an error named by its label, shown under it, and a note, such as
// why it is unavailable, follows the help.
export function CheckSetting({
  label,
  topic,
  checked,
  onChange,
  help: text,
  disabled,
  note,
}: {
  label: string;
  topic: string;
  checked: boolean;
  onChange: (on: boolean) => void;
  help: Help;
  disabled?: boolean;
  note?: string;
}) {
  const help = useHelp();
  const id = useId();
  const { box, error, errorBox } = useFieldError(id, label);
  const described = [error ? `${id}-error` : "", note ? `${id}-note` : ""]
    .filter(Boolean)
    .join(" ");
  return (
    <>
      <div className="probe-switch check-setting" ref={box}>
        <label className="check">
          <input
            id={id}
            type="checkbox"
            checked={checked}
            disabled={disabled}
            aria-describedby={described || undefined}
            aria-invalid={error ? true : undefined}
            onChange={(e) => onChange(e.target.checked)}
          />
          {label}
        </label>
        <HelpToggle topic={topic} help={help} />
      </div>
      {error && (
        <p
          className="field-error"
          id={`${id}-error`}
          role="alert"
          ref={errorBox}
        >
          {error}
        </p>
      )}
      <HelpText help={help}>{text}</HelpText>
      {note && (
        <p className="hint check-note" id={`${id}-note`}>
          {note}
        </p>
      )}
    </>
  );
}
