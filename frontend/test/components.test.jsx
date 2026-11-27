import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { HeatGrid } from "@/components/domain/heat-grid.jsx";
import { DEMO_DAYS, WindowPicker } from "@/components/domain/window-picker.jsx";
import { OtpInput } from "@/components/ui/rich.jsx";
import { Button, StatusChip } from "@/components/ui/primitives.jsx";
describe("WindowPicker", () => {
  it("disables full windows and confirms the chosen one", () => {
    const onConfirm = vi.fn();
    render(<WindowPicker days={DEMO_DAYS} onConfirm={onConfirm} />);
    const full = screen.getByRole("radio", { name: /9 AM to 12 PM/ });
    expect(full).toBeDisabled();
    fireEvent.click(screen.getByRole("radio", { name: /3 PM to 6 PM/ }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm window" }));
    expect(onConfirm).toHaveBeenCalledWith("d1", "W3");
  });
  it("never shows counts to customers, only availability words", () => {
    render(<WindowPicker days={DEMO_DAYS} readOnly />);
    expect(screen.getAllByText(/Few left|Available|Full/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/\d+ left/)).toBeNull();
  });
});
describe("OtpInput", () => {
  it("accepts a pasted code and keeps digits only", () => {
    const onChange = vi.fn();
    render(<OtpInput value="" onChange={onChange} />);
    fireEvent.paste(screen.getByLabelText("Digit 1"), { clipboardData: { getData: () => "12a3456" } });
    expect(onChange).toHaveBeenCalledWith("123456");
  });
});
describe("HeatGrid", () => {
  it("labels each cell with reserved of capacity", () => {
    render(<HeatGrid cells={[{ pin: "500084", window: "W1", capacity: 10, reserved: 7 }]} />);
    expect(screen.getByRole("button", { name: /500084 9 AM to 12 PM: 7\/10/ })).toBeInTheDocument();
  });
});
describe("primitives", () => {
  it("pairs status colour with text", () => {
    render(<StatusChip status="OUT_FOR_DELIVERY" />);
    expect(screen.getByText("Out for delivery")).toBeInTheDocument();
  });
  it("explains why a button is disabled", () => {
    render(
      <Button disabled disabledReason="Choose a window first">
        Go
      </Button>,
    );
    expect(screen.getByRole("button", { name: /Go/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Go/ })).toHaveAttribute("title", "Choose a window first");
  });
});
