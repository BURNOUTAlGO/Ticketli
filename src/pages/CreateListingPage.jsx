/**
 * CreateListingPage Component
 *
 * This page manages the complete ticket listing workflow with a multi-step form:
 * - Step 0: PNR Verification (auto-fill from IRCTC API)
 * - Step 1: Journey Details (auto-filled, read-only)
 * - Step 2: Ticket Details & Pricing (user-editable)
 * - Step 3: Contact Information (user-editable)
 * - Step 4: Review & Confirmation (read-only summary)
 *
 * Features:
 * - Real-time form validation with error messages
 * - Price constraint: cannot exceed (booking fare / seats + ₹250)
 * - Duplicate PNR prevention (checked against Firebase)
 * - Responsive design with mobile-first approach
 * - Persistent live ticket preview (currently disabled)
 * - Auth0 integration for user email auto-fill
 */

import { useState, useEffect, useCallback, useRef } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { useAuth0 } from "@auth0/auth0-react";
import { db } from "../firebase";
import {
  collection,
  addDoc,
  serverTimestamp,
  query,
  where,
  getDocs,
  doc,
  getDoc,
} from "firebase/firestore";

import {
  ChevronLeft,
  ChevronRight,
  Train,
  Ticket,
  User,
  ChevronDown,
  Check,
  Search,
  CheckCircle,
  AlertCircle,
} from "lucide-react";
import { KineticText } from "@/components/ui/kinetic-text";

// ════════════════════════════════════════════════════════════════════════════
// SECTION 1: REUSABLE UI COMPONENTS
// ════════════════════════════════════════════════════════════════════════════
// These primitive components are used throughout the form for consistency.
// They handle styling, validation states, and accessibility.

/**
 * Label Component - Reusable form label with required indicator
 * @param {React.ReactNode} children - Label text
 * @param {boolean} required - Shows red asterisk if true
 */
const Label = ({ children, required }) => (
  <label className="block text-sm font-semibold text-[var(--color-text)] mb-1.5">
    {children}
    {required && (
      <span className="ml-1" style={{ color: "var(--rail-orange)" }}>
        *
      </span>
    )}
  </label>
);

/**
 * Input Component - Reusable text/number/email/date input wrapper
 * Displays validation errors and helpful hints below the input
 * Handles readonly/disabled states with visual feedback
 * @param {string} error - Error message to display (red text)
 * @param {string} hint - Helper text to display below input
 * @param {object} props - Standard HTML input props
 */
const Input = ({ error, hint, ...props }) => (
  <div>
    <input
      className={`
        rail-focus w-full border rounded-lg px-3 py-2.5 text-sm bg-[var(--color-surface)] text-[var(--color-text)]
        placeholder:text-[var(--color-text-subtle)]
        transition-colors
        ${error ? "border-red-400" : "border-[var(--color-border)]"}
        ${
          props.readOnly || props.disabled
            ? "bg-[var(--color-surface-hover)] text-[var(--color-text-subtle)] cursor-not-allowed"
            : ""
        }
      `}
      {...props}
    />
    {error && <p className="text-red-500 text-xs mt-1">{error}</p>}
    {hint && (
      <p className="text-[var(--color-text-subtle)] text-xs mt-1">{hint}</p>
    )}
  </div>
);

// ════════════════════════════════════════════════════════════════════════════
// SECTION 2: THEME & STYLING SYSTEM
// ════════════════════════════════════════════════════════════════════════════
// Global CSS variables and utility classes for consistent theming.
// Defines the railway ticket design language (orange accent, dashed borders, etc.)

/**
 * ThemeStyles Component - Injected CSS for rail ticket design system
 * Defines:
 * - Color tokens (--rail-orange, navbar height)
 * - Button classes (.rail-btn-primary)
 * - Focus states (.rail-focus)
 * - Ticket card styling (.rail-ticket-card)
 * - Perforation effect (.rail-perforation) - mimics ticket tear line
 * - Progress bar styling (.rail-progress-track, .rail-progress-fill)
 */
const ThemeStyles = () => (
  <style>{`
    :root {
      --rail-orange: #FF6B1A;
      --rail-orange-dim: #FF6B1A1a;
      --rail-orange-mid: #FF6B1A40;
      --navbar-height: 64px;
    }
    @media (max-width: 639px) {
      :root { --navbar-height: 56px; }
    }
    .rail-btn-primary {
      background: var(--rail-orange);
      color: #ffffff;
    }
    .rail-btn-primary:hover:not(:disabled) { filter: brightness(1.08); }
    .rail-btn-primary:active:not(:disabled) { filter: brightness(0.92); }
    .rail-focus:focus {
      outline: none;
      box-shadow: 0 0 0 3px var(--rail-orange-mid);
      border-color: var(--rail-orange);
    }
    .rail-ticket-card {
      position: relative;
      background: var(--color-bg);
      border: 1.5px solid var(--color-border);
      border-radius: 16px;
      overflow: hidden;
    }
    .rail-perforation {
      position: relative;
      border-top: 1.5px dashed var(--color-border);
    }
    .rail-perforation::before,
    .rail-perforation::after {
      content: "";
      position: absolute;
      top: -9px;
      width: 18px;
      height: 18px;
      border-radius: 50%;
      background: var(--rail-page-bg, var(--color-bg));
      border: 1.5px solid var(--color-border);
    }
    .rail-perforation::before { left: -10px; }
    .rail-perforation::after  { right: -10px; }
    .rail-progress-track {
      background: var(--color-surface-hover);
    }
    .rail-progress-fill {
      background: var(--rail-orange);
    }
  `}</style>
);

// ════════════════════════════════════════════════════════════════════════════
// SECTION 3: CUSTOM DROPDOWN COMPONENT
// ════════════════════════════════════════════════════════════════════════════
// Advanced dropdown that positions menu dynamically to avoid viewport overflow.
// Uses React Portal to render menu outside component tree for proper z-indexing.

/**
 * CustomSelect Component - Smart dropdown with portal rendering
 * Features:
 * - Portal-based menu rendering (avoids CSS overflow issues)
 * - Dynamic positioning (opens up/down based on viewport space)
 * - Responsive to scroll and resize events
 * - Click-outside detection to close menu
 * - Support for disabled state
 * @param {string} value - Currently selected option
 * @param {function} onChange - Callback when option selected
 * @param {array} options - Available options to display
 * @param {boolean} disabled - Disables dropdown if true
 */
const CustomSelect = ({ value, onChange, options, disabled }) => {
  const [open, setOpen] = useState(false);
  const [menuStyle, setMenuStyle] = useState({});
  const btnRef = useRef(null);
  const menuRef = useRef(null);

  const calcPosition = useCallback(() => {
    if (!btnRef.current) return;
    const rect = btnRef.current.getBoundingClientRect();
    const viewportH = window.innerHeight;
    const spaceBelow = viewportH - rect.bottom;
    const menuHeight = Math.min(options.length * 38 + 8, 220);
    const openUpward = spaceBelow < menuHeight + 8 && rect.top > menuHeight + 8;
    setMenuStyle({
      position: "fixed",
      left: rect.left,
      width: rect.width,
      zIndex: 9999,
      ...(openUpward
        ? { bottom: viewportH - rect.top + 5 }
        : { top: rect.bottom + 5 }),
    });
  }, [options.length]);

  const handleOpen = () => {
    if (disabled) return;
    if (!open) calcPosition();
    setOpen((v) => !v);
  };

  useEffect(() => {
    if (!open) return;
    const onScroll = () => calcPosition();
    const onResize = () => calcPosition();
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [open, calcPosition]);

  useEffect(() => {
    if (!open) return;
    const handler = (e) => {
      if (
        btnRef.current &&
        !btnRef.current.contains(e.target) &&
        menuRef.current &&
        !menuRef.current.contains(e.target)
      )
        setOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open]);

  return (
    <div className="relative">
      <button
        ref={btnRef}
        type="button"
        onClick={handleOpen}
        className={`
          rail-focus w-full flex items-center justify-between gap-2 border rounded-lg
          px-3 py-2.5 text-sm text-left transition-all
          ${
            disabled
              ? "bg-[var(--color-surface-hover)] text-[var(--color-text-subtle)] cursor-not-allowed border-[var(--color-border)]"
              : `bg-[var(--color-surface)] hover:bg-[var(--color-bg)] hover:border-[var(--color-text-subtle)]
               ${open ? "border-[var(--color-border)] bg-[var(--color-bg)]" : "border-[var(--color-border)]"}`
          }
        `}
        style={open ? { borderColor: "var(--rail-orange)" } : undefined}
      >
        <span className="text-[var(--color-text)] truncate">{value}</span>
        {!disabled && (
          <ChevronDown
            size={13}
            className={`text-[var(--color-text-subtle)] flex-shrink-0 transition-transform duration-150
              ${open ? "rotate-180" : ""}`}
          />
        )}
      </button>

      {open &&
        !disabled &&
        createPortal(
          <div
            ref={menuRef}
            style={menuStyle}
            className="bg-white dark:bg-black border border-[var(--color-border)] rounded-xl shadow-xl overflow-hidden py-1"
          >
            {options.map((opt) => (
              <button
                key={opt}
                type="button"
                onClick={() => {
                  onChange(opt);
                  setOpen(false);
                }}
                className="w-full flex items-center justify-between gap-2 px-3 py-2
                         text-sm text-left hover:bg-[var(--color-surface-hover)] transition"
              >
                <span
                  className={
                    value === opt
                      ? "font-semibold text-[var(--color-text)]"
                      : "text-[var(--color-text-muted)]"
                  }
                >
                  {opt}
                </span>
                {value === opt && (
                  <Check
                    size={13}
                    className="flex-shrink-0"
                    style={{ color: "var(--rail-orange)" }}
                  />
                )}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </div>
  );
};

// ════════════════════════════════════════════════════════════════════════════
// SECTION 4: CONSTANTS & HELPER FUNCTIONS
// ════════════════════════════════════════════════════════════════════════════
// Predefined options for dropdowns and utility functions for data transformation.

/** Available train class options for dropdown */
const classOptions = ["3E", "Sleeper", "AC 3-Tier", "AC 2-Tier", "First AC"];

/** Available seat quantity options for dropdown */
const seatOptions = ["1 seat", "2 seats", "3 seats", "4 seats"];

/** Available gender options for dropdown */
const genderOptions = ["Male", "Female", "Other"];

/**
 * mapClass - Converts railway class codes to user-friendly names
 * Maps IRCTC API class codes (SL, 3A, 2A, 1A, etc.) to display labels
 * Used to normalize ticket class data from PNR verification
 * @param {string} code - Railway class code (e.g., "SL", "3A")
 * @returns {string} User-friendly class name (e.g., "Sleeper", "AC 3-Tier")
 */
const mapClass = (code) => {
  const map = {
    SL: "Sleeper",
    "3A": "AC 3-Tier",
    "2A": "AC 2-Tier",
    "1A": "First AC",
    CC: "3E",
    EC: "3E",
    "2S": "3E",
    GN: "3E",
  };
  return map[code] || "3E";
};

// ════════════════════════════════════════════════════════════════════════════
// SECTION 5: TICKET PREVIEW COMPONENTS
// ════════════════════════════════════════════════════════════════════════════
// Live ticket preview showing real-time form data as an e-ticket stub.
// These components display data in a ticket-like format for visual feedback.

/**
 * StubField Component - Single field in ticket stub
 * Displays label (uppercase, small) and value (larger, bold)
 * Used to build the ticket preview layout
 * @param {string} label - Field label (e.g., "PNR Number")
 * @param {string} value - Field value to display
 * @param {boolean} mono - Use monospace font if true (default: true)
 * @param {string} className - Additional CSS classes
 */
const StubField = ({ label, value, mono = true, className = "" }) => (
  <div className={className}>
    <p className="text-[9px] uppercase tracking-wider text-[var(--color-text-subtle)] mb-0.5">
      {label}
    </p>
    <p
      className={`text-xs font-semibold text-[var(--color-text)] truncate ${mono ? "font-mono" : ""}`}
    >
      {value || "—"}
    </p>
  </div>
);

/**
 * TicketStub Component - E-ticket preview card
 * Displays ticket details in railway ticket format:
 * - Header with e-ticket label and verification badge
 * - PNR number with verification checkmark
 * - Train info (name, number)
 * - Route visualization with arrow SVG
 * - Date and time details
 * - Perforated divider (mimics real ticket tear line)
 * - Class, seats, price
 * - Passenger info (shown on step 3+)
 * Updates in real-time as user fills form
 * @param {object} formData - Complete form state
 * @param {number} step - Current step (determines what to show)
 */
const TicketStub = ({ formData, step }) => {
  const hasRoute = formData.from && formData.to;
  const verified = !!formData.pnrNumber;

  return (
    <div className="rail-ticket-card">
      {/* Header strip */}
      <div
        className="px-4 py-2.5 flex items-center justify-between"
        style={{ background: "var(--rail-orange)" }}
      >
        <div className="flex items-center gap-1.5">
          <Train size={14} className="text-white" />
          <span className="text-xs font-bold text-white tracking-wide">
            E-TICKET PREVIEW
          </span>
        </div>
        {verified && (
          <div className="flex items-center gap-1 bg-white/20 rounded-full px-2 py-0.5">
            <Check size={11} className="text-white" />
            <span className="text-[10px] font-semibold text-white">
              VERIFIED
            </span>
          </div>
        )}
      </div>

      <div className="p-4">
        {/* PNR row */}
        <div className="flex items-center justify-between mb-3">
          <div>
            <p className="text-[9px] uppercase tracking-wider text-[var(--color-text-subtle)] mb-0.5">
              PNR Number
            </p>
            <p className="text-sm font-bold font-mono tracking-widest text-[var(--color-text)]">
              {formData.pnrNumber || "0000000000"}
            </p>
          </div>
          {verified && (
            <div
              className="flex items-center justify-center w-12 h-12 rounded-full border-2 flex-shrink-0"
              style={{
                borderColor: "var(--rail-orange)",
                color: "var(--rail-orange)",
                transform: "rotate(-4deg)",
              }}
            >
              <Check size={20} strokeWidth={3} />
            </div>
          )}
        </div>

        {/* Train name/number */}
        <div className="mb-3">
          <p className="text-[9px] uppercase tracking-wider text-[var(--color-text-subtle)] mb-0.5">
            Train
          </p>
          <p className="text-sm font-semibold text-[var(--color-text)] truncate">
            {formData.trainName
              ? `${formData.trainName}${formData.trainNumber ? ` · ${formData.trainNumber}` : ""}`
              : "—"}
          </p>
        </div>

        {/* Route visualization */}
        <div className="flex items-center gap-2 mb-3 ">
          <div className="min-w-0 flex-shrink-0 max-w-[40%] ">
            <p className="text-[9px] uppercase tracking-wider text-[var(--color-text-subtle)] mb-0.5">
              From
            </p>
            <p className="text-sm font-bold text-[var(--color-text)] truncate">
              {formData.from || "—"}
            </p>
          </div>
          <svg
            viewBox="0 0 60 12"
            className="h-[12%] flex-1 rounded-2xl  "
            preserveAspectRatio="none"
          >
            <line
              x1="2"
              y1="6"
              x2="52"
              y2="6"
              stroke={hasRoute ? "var(--rail-orange)" : "var(--color-border)"}
              strokeWidth="1.5"
              strokeDasharray={hasRoute ? "4 4" : "0"}
            />

            <path
              d="M52 2 L58 6 L52 10"
              fill="none"
              stroke={hasRoute ? "var(--rail-orange)" : "var(--color-border)"}
              strokeWidth="1"
              strokeLinecap="round"
            />
          </svg>
          <div className="min-w-0 flex-shrink-0 max-w-[40%] text-right">
            <p className="text-[9px] uppercase tracking-wider text-[var(--color-text-subtle)] mb-0.5">
              To
            </p>
            <p className="text-sm font-bold text-[var(--color-text)] truncate">
              {formData.to || "—"}
            </p>
          </div>
        </div>

        {/* Date / time grid */}
        <div className="grid grid-cols-3 gap-2 mb-3">
          <StubField label="Date" value={formData.journeyDate} />
          <StubField label="Depart" value={formData.departureTime} />
          <StubField label="Arrive" value={formData.arrivalTime} />
        </div>

        {/* Perforated divider */}
        <div className="rail-perforation my-3" />

        {/* Class / seats / price */}
        <div className="grid grid-cols-3 gap-2 mb-1">
          <StubField label="Class" value={formData.trainClass} mono={false} />
          <StubField label="Seats" value={formData.seats} mono={false} />
          <StubField
            label="Price"
            value={formData.price ? `₹${formData.price}` : null}
            className=""
          />
        </div>

        {step >= 3 && formData.fullName && (
          <>
            <div className="rail-perforation my-3" />
            <div className="grid grid-cols-3 gap-2">
              <StubField
                label="Passenger"
                value={formData.fullName}
                mono={false}
              />
              <StubField label="Age" value={formData.age} mono={false} />
              <StubField label="Gender" value={formData.gender} mono={false} />
            </div>
          </>
        )}
      </div>
    </div>
  );
};

// ════════════════════════════════════════════════════════════════════════════
// SECTION 6: PNR VERIFICATION (STEP 0)
// ════════════════════════════════════════════════════════════════════════════
// First step where user enters PNR and auto-fills journey details from IRCTC API.
// Validates PNR format (10 digits), checks for duplicates, and fetches real ticket data.

/**
 * PNRStep Component - PNR verification and auto-fill step
 * Workflow:
 * 1. User enters 10-digit PNR number
 * 2. Validate format and check if already sold/listed
 * 3. Call IRCTC API to fetch ticket details
 * 4. Display verification results with parsed data
 * 5. Pass verified data to parent via onVerified callback
 *
 * API Checks:
 * - soldPnrs collection: prevents re-listing of sold tickets
 * - tickets collection: prevents duplicate PNR listings
 * - IRCTC RapidAPI: fetches live ticket data and validates PNR
 *
 * @param {function} onVerified - Callback with verified PNR data object:
 *   { pnrNumber, trainName, trainNumber, from, to, journeyDate, etc. }
 */
const PNRStep = ({ onVerified }) => {
  const [pnr, setPnr] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [pnrData, setPnrData] = useState(null);

  const verifyPNR = async () => {
    const trimmed = pnr.trim();
    if (!/^\d{10}$/.test(trimmed)) {
      setError("PNR must be exactly 10 digits");
      return;
    }

    setLoading(true);
    setError("");
    setPnrData(null);

    try {
      const soldSnap = await getDoc(doc(db, "soldPnrs", trimmed));
      if (soldSnap.exists()) {
        setError("This ticket has already been sold and cannot be re-listed.");
        return;
      }

      const existingSnap = await getDocs(
        query(collection(db, "tickets"), where("pnrNumber", "==", trimmed)),
      );
      if (!existingSnap.empty) {
        const isSold = existingSnap.docs[0].data().sold === true;
        setError(
          isSold
            ? "This ticket has already been marked as sold and cannot be re-listed."
            : "This PNR has already been listed. Each ticket can only be listed once.",
        );
        return;
      }

      const res = await fetch(
        `https://irctc-indian-railway-pnr-status.p.rapidapi.com/getPNRStatus/${trimmed}`,
        {
          method: "GET",
          headers: {
            "x-rapidapi-key": import.meta.env.VITE_RAPIDAPI_KEY,
            "x-rapidapi-host": "irctc-indian-railway-pnr-status.p.rapidapi.com",
            "Content-Type": "application/json",
          },
        },
      );
      const json = await res.json();

      if (!json.success || !json.data) {
        setError(
          "Invalid PNR or ticket not found. Please check and try again.",
        );
        return;
      }

      const data = json.data;
      const isCancelled =
        Array.isArray(data.passengerList) &&
        data.passengerList.length > 0 &&
        data.passengerList.every((p) => p.currentStatus === "CAN");

      if (isCancelled) {
        setError("This ticket has been cancelled and cannot be listed.");
        return;
      }

      setPnrData(data);
    } catch (err) {
      console.error(err);
      setError("Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const handleConfirm = () => {
    if (!pnrData) return;

    let journeyDate = "",
      departureTime = "";
    try {
      const parsed = new Date(pnrData.dateOfJourney || "");
      if (!isNaN(parsed)) {
        journeyDate = parsed.toISOString().split("T")[0];
        departureTime = parsed.toTimeString().slice(0, 5);
      }
    } catch {}

    let arrivalTime = "";
    try {
      const parsed = new Date(pnrData.arrivalDate || "");
      if (!isNaN(parsed)) arrivalTime = parsed.toTimeString().slice(0, 5);
    } catch {}

    const numSeats = pnrData.numberOfpassenger || 1;
    const seatsStr = `${numSeats} seat${numSeats > 1 ? "s" : ""}`;
    const clampedSeats = seatOptions.includes(seatsStr) ? seatsStr : "1 seat";

    // Try to pull age/gender for the primary passenger from the PNR data, if available
    const primaryPassenger =
      Array.isArray(pnrData.passengerList) && pnrData.passengerList.length > 0
        ? pnrData.passengerList[0]
        : null;

    const rawGender = primaryPassenger?.passengerGender || "";
    const normalizedGender =
      rawGender === "M"
        ? "Male"
        : rawGender === "F"
          ? "Female"
          : rawGender === "O"
            ? "Other"
            : genderOptions.includes(rawGender)
              ? rawGender
              : "";

    onVerified({
      pnrNumber: pnrData.pnrNumber || pnr.trim(),
      trainName: pnrData.trainName || "",
      trainNumber: pnrData.trainNumber || "",
      from: pnrData.sourceStation || "",
      to: pnrData.destinationStation || "",
      journeyDate,
      departureTime,
      arrivalTime,
      trainClass: mapClass(pnrData.journeyClass),
      seats: clampedSeats,
      bookingFare: pnrData.bookingFare || 0,
      numberOfPassengers: pnrData.numberOfpassenger || 1,
      age: primaryPassenger?.passengerAge?.toString() || "",
      gender: normalizedGender,
    });
  };

  return (
    <div className="rail-ticket-card font-mono p-4 sm:p-6">
      <h2 className="text-base sm:text-lg font-bold text-[var(--color-text)]">
        Verify your ticket
      </h2>
      <p className="text-xs sm:text-sm text-[#c9c9c9] dark:text-[var(--color-text-subtle)] mt-1 mb-4 sm:mb-6">
        Enter your 10-digit PNR number to auto-fill journey details. Each PNR
        can only be listed once.
      </p>

      <Label required>PNR Number</Label>

      {/* Stack on very small screens, row on sm+ */}
      <div className="flex flex-col xs:flex-row gap-2 mb-4">
        <input
          placeholder="e.g. 8524877966"
          value={pnr}
          onChange={(e) => {
            setPnr(e.target.value.replace(/\D/g, ""));
            setError("");
            setPnrData(null);
          }}
          maxLength={10}
          className={`
            rail-focus flex-1 min-w-0 border rounded-lg px-3 py-2.5 text-sm bg-[var(--color-surface)] text-[var(--color-text)]
            placeholder:text-[var(--color-text-subtle)]
            font-mono tracking-widest transition-colors
            ${error ? "border-red-400" : "border-[var(--color-border)]"}
          `}
        />
        <button
          onClick={verifyPNR}
          disabled={loading || pnr.length !== 10}
          className="rail-btn-primary flex items-center justify-center gap-1.5
                     text-sm font-medium px-4 py-2.5 rounded-lg
                     disabled:opacity-50 transition flex-shrink-0 w-full xs:w-auto"
        >
          {loading ? (
            <svg
              className="animate-spin h-4 w-4"
              viewBox="0 0 24 24"
              fill="none"
            >
              <circle
                className="opacity-25"
                cx="12"
                cy="12"
                r="10"
                stroke="currentColor"
                strokeWidth="4"
              />
              <path
                className="opacity-75"
                fill="currentColor"
                d="M4 12a8 8 0 018-8v8z"
              />
            </svg>
          ) : (
            <Search size={15} />
          )}
          {loading ? "Checking…" : "Verify"}
        </button>
      </div>

      {error && (
        <div
          className="flex items-start gap-2 text-red-600 bg-red-50 border border-red-200
                        rounded-lg px-3 py-2.5 mb-4"
        >
          <AlertCircle size={15} className="flex-shrink-0 mt-0.5" />
          <p className="text-xs">{error}</p>
        </div>
      )}

      {pnrData && (
        <div className="border border-[var(--color-border)] rounded-xl p-4 mb-4 bg-[var(--color-surface)]">
          <div className="flex items-center gap-2 mb-3">
            <div
              className="flex items-center justify-center w-5 h-5 rounded-full"
              style={{ background: "var(--rail-orange)" }}
            >
              <Check size={12} className="text-white" strokeWidth={3} />
            </div>
            <p className="text-sm font-semibold text-[var(--color-text)]">
              PNR verified successfully
            </p>
          </div>

          <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-sm mb-4">
            {[
              ["Train", `${pnrData.trainName} (${pnrData.trainNumber})`],
              [
                "Class",
                `${pnrData.journeyClass} → ${mapClass(pnrData.journeyClass)}`,
              ],
              ["From", pnrData.sourceStation],
              ["To", pnrData.destinationStation],
              ["Departure", pnrData.dateOfJourney],
              ["Arrival", pnrData.arrivalDate || "—"],
              ["Passengers", pnrData.numberOfpassenger],
            ].map(([label, val]) => (
              <div key={label}>
                <p className="text-xs text-[#c9c9c9] dark:text-[var(--color-text-subtle)] mb-0.5">
                  {label}
                </p>
                <p className="font-semibold text-[var(--color-text)] text-xs break-words">
                  {val}
                </p>
              </div>
            ))}
          </div>

          <button
            onClick={handleConfirm}
            className="rail-btn-primary w-full flex items-center justify-center gap-2
                       text-sm font-medium py-2.5 rounded-lg transition"
          >
            <CheckCircle size={15} />
            Use this ticket's details
          </button>
        </div>
      )}

      {!pnrData && !error && (
        <p className="text-xs text-[#c9c9c9] dark:text-[var(--color-text-subtle)] mt-2">
          Your PNR number can be found on your train booking confirmation or
          ticket.
        </p>
      )}
    </div>
  );
};

// ════════════════════════════════════════════════════════════════════════════
// SECTION 7: FORM VALIDATION LOGIC
// ════════════════════════════════════════════════════════════════════════════
// Centralized validation for each step, returns error object keyed by field name.
// Called before advancing steps and before final publishing.

/**
 * validateStep - Validates form fields for a specific step
 * Returns error object with field names as keys and error messages as values.
 * Empty object = no errors, form is valid.
 *
 * Step 1 (Journey Details) Validations:
 * - From/to cities required and must be different
 * - Train name and number required
 * - Journey date: not in past, minimum 2 days from today
 * - Departure/arrival times required
 *
 * Step 2 (Pricing) Validations:
 * - Price required, must be whole number > 0
 * - Price cap: (booking fare / seats) + ₹250 (anti-scalping measure)
 *
 * Step 3 (Contact Info) Validations:
 * - Full name: letters only, min 3 chars
 * - Age: 1-120, whole number
 * - Gender: required
 * - Email: valid format (readonly)
 * - Phone: exactly 10 digits
 *
 * @param {number} step - Which step to validate (1, 2, or 3)
 * @param {object} formData - Form state to validate
 * @returns {object} Error object: { fieldName: \"error message\", ... }
 */
const validateStep = (step, formData) => {
  const errors = {};

  if (step === 1) {
    if (!formData.from.trim()) errors.from = "Starting city is required";
    if (!formData.to.trim()) errors.to = "Destination city is required";
    if (
      formData.from.trim() &&
      formData.to.trim() &&
      formData.from.trim().toLowerCase() === formData.to.trim().toLowerCase()
    )
      errors.to = "Destination must be different from starting city";

    if (!formData.trainName.trim()) errors.trainName = "Train name is required";
    if (!formData.trainNumber.trim())
      errors.trainNumber = "Train number is required";

    if (!formData.journeyDate) {
      errors.journeyDate = "Journey date is required";
    } else {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const selected = new Date(formData.journeyDate);
      const minDate = new Date(today);
      minDate.setDate(minDate.getDate() + 2);
      if (selected < today)
        errors.journeyDate = "Journey date cannot be in the past";
      else if (selected < minDate)
        errors.journeyDate = "Journey date must be at least 2 days from today";
    }

    if (!formData.departureTime)
      errors.departureTime = "Departure time is required";
    if (!formData.arrivalTime) errors.arrivalTime = "Arrival time is required";
  }

  if (step === 2) {
    const perSeat = Math.round(
      (Number(formData.bookingFare) || 0) /
        (Number(formData.numberOfPassengers) || 1),
    );
    const maxPrice = perSeat + 250;
    if (!formData.price) errors.price = "Price is required";
    else if (!/^\d+$/.test(formData.price.toString().trim()))
      errors.price = "Price should be a whole number";
    else if (Number(formData.price) <= 0)
      errors.price = "Price must be greater than 0";
    else if (Number(formData.price) > maxPrice)
      errors.price = `Price cannot exceed ₹${maxPrice} (booking fare + ₹250)`;
  }

  if (step === 3) {
    if (!formData.fullName.trim()) errors.fullName = "Full name is required";
    else if (!/^[a-zA-Z\s]+$/.test(formData.fullName.trim()))
      errors.fullName = "Name should contain only letters";
    else if (formData.fullName.trim().length < 3)
      errors.fullName = "Name must be at least 3 characters";

    if (!formData.age || !formData.age.toString().trim()) {
      errors.age = "Age is required";
    } else if (!/^\d+$/.test(formData.age.toString().trim())) {
      errors.age = "Age should be a whole number";
    } else if (Number(formData.age) < 1 || Number(formData.age) > 120) {
      errors.age = "Enter a valid age";
    }

    if (!formData.gender || !formData.gender.trim())
      errors.gender = "Gender is required";

    if (!formData.email.trim()) errors.email = "Email is required";
    else if (!/\S+@\S+\.\S+/.test(formData.email))
      errors.email = "Enter a valid email";

    if (!formData.phone.trim()) errors.phone = "Phone number is required";
    else if (!/^\d{10}$/.test(formData.phone.trim()))
      errors.phone = "Phone number must be exactly 10 digits";
  }

  return errors;
};

// ════════════════════════════════════════════════════════════════════════════
// SECTION 8: FORM STEPS (UI COMPONENTS)
// ════════════════════════════════════════════════════════════════════════════
// Individual step components displayed based on current step number.
// Each step is a separate form section with its own fields and validation.

/**
 * Step 1 Component - Journey Details (Read-Only)
 * Displays journey info auto-filled from PNR verification.
 * All fields are locked/readonly because they come from verified PNR data.
 * Shows a banner explaining fields cannot be edited.
 * Fields: From, To, Train Name, Train Number, Journey Date, Times
 */
const Step1 = ({ formData, handleChange, errors }) => (
  <div className="rail-ticket-card font-mono p-4 sm:p-6">
    <h2 className="text-base sm:text-lg font-bold text-[var(--color-text)]">
      Journey details
    </h2>
    <p className="text-xs sm:text-sm text-[#c9c9c9] dark:text-[var(--color-text-subtle)] mt-1 mb-1 sm:mb-2">
      Journey details have been auto-filled from your PNR and are locked.
    </p>
    <div
      className="flex items-center gap-1.5 rounded-lg px-3 py-2 mb-4 sm:mb-5 border"
      style={{
        background: "var(--rail-orange-dim)",
        borderColor: "var(--rail-orange-mid)",
      }}
    >
      <CheckCircle
        size={13}
        className="flex-shrink-0"
        style={{ color: "var(--rail-orange)" }}
      />
      <p className="text-xs" style={{ color: "var(--rail-orange)" }}>
        Fields below are auto-filled from PNR and cannot be edited.
      </p>
    </div>

    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4 mb-3 sm:mb-4">
      <div>
        <Label required>From</Label>
        <Input value={formData.from} readOnly error={errors.from} />
      </div>
      <div>
        <Label required>To</Label>{" "}
        <Input value={formData.to} readOnly error={errors.to} />
      </div>
    </div>

    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4 mb-3 sm:mb-4">
      <div>
        <Label required>Train Name</Label>{" "}
        <Input value={formData.trainName} readOnly error={errors.trainName} />
      </div>
      <div>
        <Label required>Train Number</Label>
        <Input
          value={formData.trainNumber}
          readOnly
          error={errors.trainNumber}
        />
      </div>
    </div>

    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4 mb-3 sm:mb-4">
      <div>
        <Label required>Journey Date</Label>
        <Input
          type="date"
          value={formData.journeyDate}
          readOnly
          error={errors.journeyDate}
        />
      </div>
      <div className="hidden sm:block" />
    </div>

    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
      <div>
        <Label required>Departure Time</Label>
        <Input
          type="time"
          value={formData.departureTime}
          readOnly
          error={errors.departureTime}
        />
      </div>
      <div>
        <Label required>Arrival Time</Label>
        <Input
          type="time"
          value={formData.arrivalTime}
          readOnly
          error={errors.arrivalTime}
        />
      </div>
    </div>
  </div>
);

/**
 * Step 2 Component - Ticket Details & Pricing
 * User-editable fields for ticket specifics and pricing strategy.
 * Train class and seats are locked (from PNR), but price is editable.
 * Shows price constraints based on booking fare and seat count.
 * Fields: Train Class (locked), Seats (locked), Price (editable), Description (optional)
 */
const Step2 = ({ formData, handleChange, errors }) => {
  const perSeat = Math.round(
    (Number(formData.bookingFare) || 0) /
      (Number(formData.numberOfPassengers) || 1),
  );
  const maxPrice = perSeat + 250;

  return (
    <div className="rail-ticket-card font-mono p-4 sm:p-6">
      <h2 className="text-base sm:text-lg font-bold text-[var(--color-text)]">
        Ticket details
      </h2>
      <p className="text-xs sm:text-sm text-[#c9c9c9] dark:text-[var(--color-text-subtle)] mt-1 mb-4 sm:mb-6">
        Specify the number of seats and your asking price.
      </p>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4 mb-4 sm:mb-5">
        <div>
          <Label required>Train Class</Label>
          <CustomSelect
            value={formData.trainClass}
            onChange={() => {}}
            options={classOptions}
            disabled
          />
          <p className="text-[#c9c9c9] dark:text-[var(--color-text-subtle)] text-xs mt-1">
            Auto-filled from PNR, cannot be changed.
          </p>
        </div>
        <div>
          <Label required>Number of Seats</Label>
          <CustomSelect
            value={formData.seats}
            onChange={() => {}}
            options={seatOptions}
            disabled
          />
          <p className="text-[#c9c9c9] dark:text-[var(--color-text-subtle)] text-xs mt-1">
            Auto-filled from PNR, cannot be changed.
          </p>
        </div>
      </div>

      <div className="mb-4 sm:mb-5">
        <Label required>Price per Seat (₹)</Label>
        <Input
          placeholder="e.g. 450"
          type="number"
          value={formData.price}
          onChange={handleChange("price")}
          error={errors.price}
          hint={
            !errors.price && formData.bookingFare
              ? `Max allowed: ₹${maxPrice} (₹${perSeat} per seat + ₹250)`
              : !errors.price
                ? "Set a fair price based on the original booking fare."
                : undefined
          }
        />
      </div>

      <div>
        <Label>Description</Label>
        <textarea
          placeholder="Any additional info buyers should know…"
          rows={3}
          value={formData.description}
          onChange={handleChange("description")}
          className="rail-focus w-full border border-[var(--color-border)] bg-[var(--color-surface)] rounded-lg px-3 py-2.5
                     text-sm text-[var(--color-text)] placeholder:text-[var(--color-text-subtle)] resize-none
                     transition-colors"
        />
      </div>
    </div>
  );
};

/**
 * Step 3 Component - Contact Information
 * User details for buyer communication.
 * Email is readonly (from Auth0 login) and cannot be changed.
 * Fields: Full Name (editable), Age (editable), Gender (editable),
 *         Email (readonly), Phone (editable)
 */
const Step3 = ({ formData, handleChange, errors }) => (
  <div className="rail-ticket-card font-mono p-4 sm:p-6">
    <h2 className="text-base sm:text-lg font-bold text-[var(--color-text)]">
      Contact info
    </h2>
    <p className="text-xs sm:text-sm text-[#c9c9c9] dark:text-[var(--color-text-subtle)] mt-1 mb-4 sm:mb-6">
      How should buyers reach you?
    </p>

    <div className="mb-3 sm:mb-4 ">
      <Label required>Full Name</Label>
      <Input
        placeholder="e.g. Abhinav Maurya"
        value={formData.fullName}
        onChange={handleChange("fullName")}
        error={errors.fullName}
      />
    </div>

    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4 mb-3 sm:mb-4">
      <div>
        <Label required>Age</Label>
        <Input
          placeholder="e.g. 29"
          type="number"
          min="1"
          max="120"
          value={formData.age}
          onChange={handleChange("age")}
          error={errors.age}
        />
      </div>
      <div>
        <Label required>Gender</Label>
        <CustomSelect
          value={formData.gender || "Select gender"}
          onChange={(val) =>
            handleChange("gender")({ target: { value: val } })
          }
          options={genderOptions}
        />
        {errors.gender && (
          <p className="text-red-500 text-xs mt-1">{errors.gender}</p>
        )}
      </div>
    </div>

    <div className="mb-3 sm:mb-4">
      <Label required>Email</Label>
      <Input
        type="email"
        placeholder="e.g. thisisabhi@gmail.com"
        value={formData.email}
        readOnly
        error={errors.email}
        hint="This is your logged-in account email and cannot be changed here."
      />
    </div>

    <div>
      <Label required>Phone</Label>
      <Input
        type="tel"
        placeholder="e.g. 97951076XX"
        value={formData.phone}
        onChange={handleChange("phone")}
        error={errors.phone}
      />
    </div>
  </div>
);

// ════════════════════════════════════════════════════════════════════════════
// SECTION 9: REVIEW & CONFIRMATION (STEP 4)
// ════════════════════════════════════════════════════════════════════════════
// Final review page showing all collected data before publishing to marketplace.
// All fields are readonly - user cannot edit from this screen.

/**
 * ReviewRow Component - Single row in review section
 * Displays label-value pairs with proper styling.
 * Used to build review summary layout.
 * @param {string} label - Field label
 * @param {string} value - Value to display
 * @param {boolean} muted - Lighter color for secondary info
 */
const ReviewRow = ({ label, value, muted = false }) => (
  <div
    className="flex items-start justify-between gap-3 py-2.5
                  border-b border-[var(--color-border)] last:border-b-0"
  >
    <span className="text-sm text-sm text-[#c9c9c9] dark:text-[var(--color-text-subtle)] flex-shrink-0">
      {label}
    </span>
    <span
      className={`text-sm text-right break-all sm:break-words
      ${muted ? "text-[var(--color-text)]" : "font-semibold text-[var(--color-text)]"}`}
    >
      {value}
    </span>
  </div>
);

/**
 * Step 4 Component - Review & Confirm
 * Final summary page showing all ticket and contact information.
 * Organized into 3 sections:
 * 1. Journey Details - Train, Route, Date, Timing
 * 2. Ticket Details - Class, Seats, Price, Description
 * 3. Contact Info - Name, Age, Gender, Phone
 * User reviews and then clicks "Publish Listing" to save to database.
 */
const Step4 = ({ formData }) => (
  <div className="rail-ticket-card font-mono p-4 sm:p-6">
    <h2 className="text-base  sm:text-lg font-bold text-[var(--color-text)]">
      Review your listing
    </h2>
    <p className="text-xs sm:text-sm text-[#c9c9c9] dark:text-[var(--color-text-subtle)] mt-1 mb-4 sm:mb-6">
      Confirm all details before publishing.
    </p>

    {formData.pnrNumber && (
      <div
        className="flex items-center gap-2 rounded-lg px-3 py-2 mb-4 flex-wrap border"
        style={{
          background: "var(--rail-orange-dim)",
          borderColor: "var(--rail-orange-mid)",
        }}
      >
        <CheckCircle
          size={14}
          className="flex-shrink-0"
          style={{ color: "var(--rail-orange)" }}
        />
        <p
          className="text-xs font-medium"
          style={{ color: "var(--rail-orange)" }}
        >
          PNR Verified: <span className="font-mono">{formData.pnrNumber}</span>
        </p>
      </div>
    )}

    {/* Journey */}
    <div className="mb-5">
      <div className="flex items-center gap-2 mb-2">
        <Train
          size={16}
          className="text-[var(--color-text-muted)] flex-shrink-0"
        />
        <h3 className="text-sm font-bold text-[var(--color-text)]">
          Journey Details
        </h3>
      </div>
      <div className="border border-[var(--color-border)] rounded-lg px-3 sm:px-4">
        <ReviewRow
          label="Train"
          value={
            formData.trainName || formData.trainNumber
              ? `${formData.trainName || "—"}${formData.trainNumber ? ` (${formData.trainNumber})` : ""}`
              : "—"
          }
        />
        <ReviewRow
          label="Route"
          value={`${formData.from || "—"} → ${formData.to || "—"}`}
        />
        <ReviewRow label="Date" value={formData.journeyDate || "—"} />
        <ReviewRow
          label="Timing"
          value={`${formData.departureTime || "—"} → ${formData.arrivalTime || "—"}`}
        />
      </div>
    </div>

    {/* Ticket */}
    <div className="mb-5">
      <div className="flex items-center gap-2 mb-2">
        <Ticket
          size={16}
          className="text-[var(--color-text-muted)] flex-shrink-0"
        />
        <h3 className="text-sm font-bold text-[var(--color-text)]">
          Ticket Details
        </h3>
      </div>
      <div className="border border-[var(--color-border)] rounded-lg px-3 sm:px-4">
        <ReviewRow label="Class" value={formData.trainClass || "—"} />
        <ReviewRow label="Seats" value={formData.seats || "—"} />
        <ReviewRow
          label="Price"
          value={formData.price ? `₹${formData.price} / seat` : "—"}
        />
      </div>
      {formData.description && (
        <p className="text-sm text-[var(--color-text-muted)] mt-2">
          {formData.description}
        </p>
      )}
    </div>

    {/* Contact */}
    <div>
      <div className="flex items-center gap-2 mb-2">
        <User
          size={16}
          className="text-[var(--color-text-muted)] flex-shrink-0"
        />
        <h3 className="text-sm font-bold text-[var(--color-text)]">
          Contact Info
        </h3>
      </div>
      <div className="border border-[var(--color-border)] rounded-lg px-3 sm:px-4">
        <ReviewRow label="Name" value={formData.fullName || "—"} />
        <ReviewRow label="Age" value={formData.age || "—"} />
        <ReviewRow label="Gender" value={formData.gender || "—"} />
        <ReviewRow
          label="Phone"
          value={formData.phone || "Not provided"}
          muted={!formData.phone}
        />
      </div>
    </div>
  </div>
);

// ════════════════════════════════════════════════════════════════════════════
// SECTION 10: MAIN PAGE COMPONENT & STATE MANAGEMENT
// ════════════════════════════════════════════════════════════════════════════
// CreateListingPage orchestrates the multi-step form workflow with state management.
// Handles step navigation, validation, error tracking, and database publishing.

/** Step labels for progress bar display */
const STEP_LABELS = ["Verify", "Journey", "Pricing", "Contact", "Review"];

/**
 * CreateListingPage - Main component for ticket listing creation
 * Multi-step form workflow with 5 steps:
 * 0. PNR Verification -> 1. Journey Details -> 2. Pricing -> 3. Contact Info -> 4. Review
 *
 * State Variables:
 * - step: Current form step (0-4)
 * - direction: Navigation direction ("fwd"/"back") for animations
 * - publishing: Loading state during database save
 * - errors: Form validation errors object
 * - formData: Complete form state with all user inputs
 *
 * Key Features:
 * - Real-time validation with error display
 * - Progress bar (shown after step 0)
 * - Responsive layout (mobile-first design)
 * - Auth0 integration for email auto-fill
 * - Firebase Firestore persistence
 * - Duplicate PNR prevention
 */
const CreateListingPage = () => {
  const { user } = useAuth0();
  
  // ── Step Navigation State ──
  const [step, setStep] = useState(0);
  const [direction, setDirection] = useState("fwd");
  
  // ── Publishing State ──
  const [publishing, setPublishing] = useState(false);
  
  // ── Validation State ──
  const [errors, setErrors] = useState({});
  
  // ── Router Navigation ──
  const navigate = useNavigate();

  // ── Form Data State ──
  // Initialized with defaults and gradually filled as user progresses
  const [formData, setFormData] = useState({
    // PNR Verification (Step 0)
    pnrNumber: "",
    
    // Journey Details (Step 1 - auto-filled from PNR, readonly)
    from: "",
    to: "",
    trainName: "",
    trainNumber: "",
    journeyDate: "",
    departureTime: "",
    arrivalTime: "",
    
    // Ticket Details (Step 2 - partially editable)
    trainClass: "3E",
    seats: "1 seat",
    price: "",
    description: "",
    bookingFare: 0,           // From PNR for price validation
    numberOfPassengers: 1,    // From PNR for price calculation
    
    // Contact Info (Step 3 - user editable)
    fullName: "",
    age: "",
    gender: "",
    email: "",
    phone: "",
  });

  // ── Effect: Auto-fill email from Auth0 user ──
  // Runs when user auth state changes
  // Email is readonly and cannot be changed by user
  useEffect(() => {
    if (user) {
      setFormData((prev) => ({
        ...prev,
        email: user.email ? user.email.toLowerCase() : prev.email,
        listerPhoto: user.picture || prev.listerPhoto || null,
      }));
    }
  }, [user]);

  // ── Handler: PNR Verification Callback ──
  // Called from PNRStep when user verifies a valid PNR
  // Merges verified PNR data into form and advances to Step 1
  const handlePNRVerified = useCallback((pnrFields) => {
    setFormData((prev) => ({ ...prev, ...pnrFields }));
    setDirection("fwd");
    setStep(1);
  }, []);

  // ── Handler: Input Change ──
  // Curried function that updates field value and clears its error
  // Usage: onChange={handleChange("price")}
  const handleChange = useCallback(
    (field) => (e) => {
      const value = e.target.value;
      setFormData((prev) => ({ ...prev, [field]: value }));
      setErrors((prev) => ({ ...prev, [field]: undefined }));
    },
    [],
  );

  // ── Handler: Go Back Button ──
  // Moves to previous step (disabled on Step 1)
  const goBack = () => {
    setDirection("back");
    setStep((s) => s - 1);
  };

  // ── Handler: Next Button ──
  // Validates current step, shows errors if any, or advances to next step
  const handleNext = () => {
    const stepErrors = validateStep(step, formData);
    if (Object.keys(stepErrors).length > 0) {
      setErrors(stepErrors);
      return;
    }
    setErrors({});
    setDirection("fwd");
    setStep((s) => s + 1);
  };

  // ── Handler: Publish Listing ──
  // Final validation of all steps before saving to database
  // Steps through to show first error if validation fails
  // Prevents duplicate PNR listings
  // Creates Firestore document with all ticket and user info
  const handlePublish = async () => {
    // Validate all steps (1, 2, 3) combined
    const allErrors = {
      ...validateStep(1, formData),
      ...validateStep(2, formData),
      ...validateStep(3, formData),
    };

    // Show errors and navigate to first failing step
    if (Object.keys(allErrors).length > 0) {
      setErrors(allErrors);
      if (Object.keys(validateStep(1, formData)).length > 0) setStep(1);
      else if (Object.keys(validateStep(2, formData)).length > 0) setStep(2);
      else setStep(3);
      return;
    }

    setPublishing(true);
    try {
      // ── Final Duplicate Check ──
      // Before saving, verify PNR hasn't been sold or listed by another user
      if (formData.pnrNumber) {
        // Check soldPnrs collection (tickets marked as sold)
        const soldSnap = await getDoc(doc(db, "soldPnrs", formData.pnrNumber));
        if (soldSnap.exists()) {
          alert("This ticket has already been sold. Please start over.");
          setPublishing(false);
          navigate("/create-listing");
          return;
        }
        
        // Check tickets collection (already listed, not sold yet)
        const dupSnap = await getDocs(
          query(
            collection(db, "tickets"),
            where("pnrNumber", "==", formData.pnrNumber),
          ),
        );
        if (!dupSnap.empty) {
          alert("This PNR has already been listed. Please start over.");
          setPublishing(false);
          navigate("/create-listing");
          return;
        }
      }

      // ── Save to Database ──
      // Create new ticket document in Firestore with all collected data
      await addDoc(collection(db, "tickets"), {
        ...formData,                      // All user input fields
        uid: user?.sub || null,           // Auth0 unique user ID
        listerPhoto: user?.picture || null, // User avatar from Auth0
        createdAt: serverTimestamp(),     // Auto-set by Firebase
        status: "active",                 // Ticket is active/available
        sold: false,                      // Not yet purchased
      });
      
      // ── Redirect to Browse ──
      // Show success by navigating to listings page
      navigate("/browse");
    } catch (err) {
      console.error("Publish failed:", err);
      alert("Something went wrong. Please try again.");
    } finally {
      setPublishing(false);
    }
  };

  // ── Progress Calculation ──
  // Converts step number (0-4) to percentage for progress bar width
  const progressPct = step === 0 ? 0 : (step / 4) * 100;

  return (
    <>
      <ThemeStyles />
      <div
        className="min-h-screen flex justify-center px-3 sm:px-4 md:px-6
                   pb-10 sm:pb-14 bg-[var(--color-bg)] text-[var(--color-text)] "
        style={{ paddingTop: "calc(var(--navbar-height, 64px) + 1.25rem)" }}
      >
        <div className="w-full max-w-5xl">
          {/* ── Page Title ── */}
          <KineticText
            text="List Your Ticket"
            className="text-[2.41rem]  sm:text-[3.75rem] md:text-[4.5rem] lg:text-[4.25rem]
                       leading-tight tracking-[-2%] sm:tracking-[-3%] [font-optical-sizing:auto]
                       flex items-center justify-center text-center
                       mt-5 sm:mt-4 mb-5 sm:mb-8 md:mb-9 font-sans "
          />

          {/* ── Progress Bar (shown after PNR step) ── */}
          {/* Shows step labels and filled progress indicator */}
          {step > 0 && (
            <div className="max-w-2xl mx-auto mb-6 sm:mb-9 px-1 sm:px-0">
              <div className="flex items-center justify-between mb-2">
                {STEP_LABELS.slice(1).map((label, i) => {
                  const stepNum = i + 1;
                  const active = stepNum <= step;
                  return (
                    <span
                      key={label}
                      className="text-[9px] xs:text-[10px] sm:text-xs font-mono font-semibold transition-colors text-center flex-1"
                      style={{
                        color: active
                          ? "var(--rail-orange)"
                          : "var(--color-text-subtle)",
                      }}
                    >
                      {label}
                    </span>
                  );
                })}
              </div>
              <div className="rail-progress-track h-1 rounded-full overflow-hidden">
                <div
                  className="rail-progress-fill h-full rounded-full"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>
          )}

          {/* ── Two-Column Layout: Form + Ticket Stub ── */}
          {/* Form on left, persistent ticket preview on right (currently disabled) */}
          <div className="flex flex-col lg:flex-row gap-5 sm:gap-8 max-w-5xl mx-auto items-center justify-center">
            {/* ── Form Column (main content) ── */}
            <div className="w-full lg:flex-1 lg:max-w-2xl min-w-0">
              {/* ── Step Renderer ── */}
              {/* Conditionally renders the appropriate step component */}
              <div key={step}>
                {step === 0 && <PNRStep onVerified={handlePNRVerified} />}
                {step === 1 && (
                  <Step1
                    formData={formData}
                    handleChange={handleChange}
                    errors={errors}
                  />
                )}
                {step === 2 && (
                  <Step2
                    formData={formData}
                    handleChange={handleChange}
                    errors={errors}
                  />
                )}
                {step === 3 && (
                  <Step3
                    formData={formData}
                    handleChange={handleChange}
                    errors={errors}
                  />
                )}
                {step === 4 && <Step4 formData={formData} />}
              </div>

              {/* ── Navigation Buttons (shown after Step 0) ── */}
              {step > 0 && (
                <div className="flex flex-col xs:flex-row items-stretch xs:items-center justify-between gap-3 mt-6 sm:mt-9">
                  {/* Back Button */}
                  <button
                    onClick={goBack}
                    disabled={step === 1}
                    className="rail-focus order-2 xs:order-1 flex items-center justify-center gap-1
                               border border-[var(--color-border)] text-[var(--color-text)]
                               text-sm font-medium px-4 py-2.5 rounded-lg
                               hover:bg-[var(--color-surface-hover)] disabled:opacity-40 transition"
                  >
                    <ChevronLeft size={16} />
                    Back
                  </button>

                  {/* Right Side: Next or Publish Button */}
                  <div className="order-1 xs:order-2 flex items-center gap-2 sm:gap-3">
                    {step < 4 ? (
                      <button
                        onClick={handleNext}
                        className="rail-btn-primary w-full xs:w-auto flex items-center justify-center gap-1 text-sm font-medium
                                   px-4 sm:px-5 py-2.5 rounded-lg transition"
                      >
                        Next
                        <ChevronRight size={16} />
                      </button>
                    ) : (
                      <button
                        onClick={handlePublish}
                        disabled={publishing}
                        className="rail-btn-primary w-full xs:w-auto flex items-center justify-center gap-2 text-sm font-medium
                                   px-4 sm:px-5 py-2.5 rounded-lg
                                   disabled:opacity-60 transition"
                      >
                        {publishing ? (
                          <>
                            <svg
                              className="animate-spin h-4 w-4"
                              viewBox="0 0 24 24"
                              fill="none"
                            >
                              <circle
                                className="opacity-25"
                                cx="12"
                                cy="12"
                                r="10"
                                stroke="currentColor"
                                strokeWidth="4"
                              />
                              <path
                                className="opacity-75"
                                fill="currentColor"
                                d="M4 12a8 8 0 018-8v8z"
                              />
                            </svg>
                            Publishing…
                          </>
                        ) : (
                          "Publish Listing"
                        )}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* ── Ticket Stub Column (Currently Disabled) ── */}
            {/* Persistent live ticket preview on right side */}
            {/* Would show real-time ticket as user fills form */}
            {/* Currently hidden via CSS comment, can be re-enabled */}
            {/* <div className="w-full lg:w-[340px] lg:flex-shrink-0 lg:sticky lg:top-6">
              <TicketStub formData={formData} step={step} />
            </div> */}
          </div>
        </div>
      </div>
    </>
  );
};

export default CreateListingPage;