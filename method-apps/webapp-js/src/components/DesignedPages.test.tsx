import { useState, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { fieldsForContract, type RunField } from "@pipelex/mthds-form";
import type { FieldEnv } from "@pipelex/mthds-form/react";
import { useFileInputs } from "@/hooks/useFileInputs";
import type { AppDesign } from "@/lib/design";
import { buildFilePreparationError } from "@/lib/errors";
import { requireContract, requireInputForm } from "@/lib/runInputs";
import { INPUT_FORM, PIPE_IO_CONTRACTS } from "@/test/fixtures/contracts/summarize-pdf";
import { DesignedForm } from "./DesignedForm";
import { DesignedResult } from "./DesignedResult";
import { MethodSlotProvider } from "./MethodSlot";
import { RunInputsForm } from "./RunInputsForm";
import { RunResult } from "./RunResult";

const text = (name: string): RunField => ({ name, kind: "text", required: true });
/** A document field, as the kernel derives one from a recorded contract, under another name. */
const [DOCUMENT] = fieldsForContract(
  requireContract(PIPE_IO_CONTRACTS, "summarize_pdf", "summarize_pdf"),
  requireInputForm(INPUT_FORM, "summarize_pdf", "summarize_pdf"),
);
const FIELDS: RunField[] = [text("subject"), { ...DOCUMENT!, name: "report" }];

const input = (path: string) => ({ type: "MthdsField", props: { path }, children: [] });
const formLayout = (subject = "/inputs/subject") => ({
  root: "composer",
  elements: {
    composer: {
      type: "Composer",
      props: { headline: "A headline", lede: "A lede", columns: "2", runLabel: "Go now" },
      children: ["subject", "report"],
      on: { press: [{ action: "validateForm" }, { action: "run" }] },
    },
    subject: input(subject),
    report: input("/inputs/report"),
  },
});

const resultLayout = (path = "merchant") => ({
  root: "page",
  elements: {
    page: {
      type: "Stack",
      props: { direction: "vertical", gap: "xl" },
      children: ["title", "who"],
    },
    title: { type: "Heading", props: { text: "Read it", level: "h1" }, children: [] },
    who: { type: "MthdsResult", props: { path: `/result/${path}` }, children: [] },
  },
});
const RESULT = {
  name: "output",
  kind: "object",
  required: true,
  fields: [text("merchant")],
} as RunField;

function Slot({
  form = null,
  result = null,
  children,
}: Partial<Pick<AppDesign, "form" | "result">> & { children: ReactNode }) {
  return (
    <MethodSlotProvider slot={{ form, result, onRunStarted: () => {}, onResultTitled: () => {} }}>
      {children}
    </MethodSlotProvider>
  );
}

/** A host holding the form's values, with a button that fills them from outside the form. */
function Form({ layout, disabled, env }: { layout: object; disabled?: boolean; env?: FieldEnv }) {
  const [values, setValues] = useState<Record<string, unknown>>({ subject: "first" });
  return (
    <Slot form={{ Page: DesignedForm, layout }}>
      <RunInputsForm
        fields={FIELDS}
        values={values}
        onValuesChange={setValues}
        disabled={disabled}
        env={env}
      />
      <button onClick={() => setValues((current) => ({ ...current, subject: "filled" }))}>
        Fill
      </button>
      <output>{String(values.subject)}</output>
    </Slot>
  );
}

/** The form as `npm run add-method` writes it for a method that takes a file. */
function UploadingForm({ designed, maxBytes }: { designed: boolean; maxBytes?: number }) {
  const [values, setValues] = useState<Record<string, unknown>>({ subject: "first" });
  const { dropFile, uploadingIds, fileError, clearError } = useFileInputs({
    setValues,
    requestUpload: async () => ({
      ok: false,
      error: buildFilePreparationError(new Error("refused")),
    }),
    maxBytes,
  });
  return (
    <Slot form={designed ? { Page: DesignedForm, layout: formLayout() } : null}>
      <RunInputsForm
        fields={FIELDS}
        values={values}
        onValuesChange={(next) => {
          clearError();
          setValues(next);
        }}
        env={{ onDropFile: dropFile, uploadingIds }}
      />
      {fileError && <p role="alert">{fileError.message}</p>}
    </Slot>
  );
}
const subject = () => screen.getByRole("textbox", { name: /subject/i });

describe("a designed form", () => {
  it("draws the layout's inputs alone, without its headline, its lede or its button", () => {
    render(<Form layout={formLayout()} />);
    expect(subject()).toHaveValue("first");
    expect(subject().closest("fieldset")).not.toBeNull();
    expect(screen.queryByText("A headline")).not.toBeInTheDocument();
    expect(screen.queryByText("A lede")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Go now" })).not.toBeInTheDocument();
  });

  it("keeps one set of values with the form around it, both ways", () => {
    render(<Form layout={formLayout()} />);
    fireEvent.change(subject(), { target: { value: "typed" } });
    expect(screen.getByRole("status")).toHaveTextContent("typed");
    fireEvent.click(screen.getByRole("button", { name: "Fill" }));
    expect(subject()).toHaveValue("filled");
  });

  it("hands a dropped file over by the value's own path, as the plain form does", async () => {
    const onDropFile = vi.fn();
    const { container } = render(
      <Form layout={formLayout()} env={{ onDropFile, uploadingIds: new Set() }} />,
    );
    const file = new File(["%PDF"], "a.pdf", { type: "application/pdf" });
    await act(async () => {
      fireEvent.change(container.querySelector('input[type="file"]')!, {
        target: { files: [file] },
      });
    });
    expect(onDropFile).toHaveBeenCalledWith("report", file);
  });

  it.each([
    ["a refused grant", "designed", {}],
    ["a file that is too large", "designed", { maxBytes: 1 }],
    ["a refused grant", "plain", {}],
    ["a file that is too large", "plain", { maxBytes: 1 }],
  ] as const)(
    "keeps the error of %s on screen in the %s form, until a value changes",
    async (_, drawn, options) => {
      const { container } = render(<UploadingForm designed={drawn === "designed"} {...options} />);
      const file = new File(["%PDF"], "a.pdf", { type: "application/pdf" });
      await act(async () => {
        fireEvent.change(container.querySelector('input[type="file"]')!, {
          target: { files: [file] },
        });
      });
      expect(await screen.findByRole("alert")).toBeInTheDocument();
      fireEvent.change(subject(), { target: { value: "typed" } });
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(subject()).toHaveValue("typed");
    },
  );

  it("holds every control while a run is going", () => {
    render(<Form layout={formLayout()} disabled />);
    expect(subject()).toBeDisabled();
  });

  it("gives way to the plain form when the layout names an input the method no longer has", () => {
    render(<Form layout={formLayout("/inputs/topic")} />);
    expect(subject()).toHaveValue("first");
    expect(subject().closest("fieldset")).toBeNull();
  });
});

describe("a designed result", () => {
  const draw = (layout: object) =>
    render(
      <Slot result={{ Page: DesignedResult, layout }}>
        <RunResult field={RESULT} value={{ merchant: "Corner shop" }} name="receipt" />
      </Slot>,
    );

  it("draws the layout over the run's result, in the labelled result region", () => {
    draw(resultLayout());
    expect(screen.getByRole("region")).toContainElement(
      screen.getByRole("heading", { level: 1, name: "Read it" }),
    );
    expect(screen.getByText("Corner shop")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "JSON" })).not.toBeInTheDocument();
  });

  it("gives way to the plain result when the layout does not fit it", () => {
    draw(resultLayout("seller"));
    expect(screen.queryByText("Read it")).not.toBeInTheDocument();
    expect(screen.getByText("Corner shop")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "JSON" })).toBeInTheDocument();
  });
});
