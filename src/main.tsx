import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter } from "react-router-dom";
import { MotionConfig } from "motion/react";
import { Toaster } from "sonner";
import { queryClient } from "./api";
import App from "./App";
import { ErrorBoundary } from "./components";
import "./styles.css";
const toastOffset = {
  bottom: "var(--toast-offset-bottom)",
  right: "var(--toast-offset-side)",
  left: "var(--toast-offset-side)",
};
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <MotionConfig reducedMotion="user">
            <App />
            {/* Every toast dismisses itself and can be closed by hand; success and info close
                after 4s even when hovered (see toast.ts). Offsets keep toasts in the corner,
                clear of the edges and above the phone navigation (styles.css). */}
            <Toaster
              richColors
              closeButton
              duration={5000}
              position="bottom-right"
              offset={toastOffset}
              mobileOffset={toastOffset}
            />
          </MotionConfig>
        </BrowserRouter>
      </QueryClientProvider>
    </ErrorBoundary>
  </React.StrictMode>,
);
