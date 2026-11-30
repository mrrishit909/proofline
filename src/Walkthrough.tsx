// /walkthrough: the self-guided walkthrough inside the product. No session, no API call.
import { useEffect, useRef } from "react";
import { mount } from "./walkthrough/core";
import "./walkthrough/walkthrough.css";
import { Link, Wordmark } from "./main";

export function Walkthrough() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => mount(ref.current!), []);
  return (
    <div className="plain">
      <header className="plain-top"><Wordmark label="Proofline, home" /><span className="sp" /><Link className="go" to="/pricing">Pricing</Link><Link className="go" to="/workspace">Open the workspace</Link></header>
      <main id="main"><div ref={ref} /></main>
    </div>
  );
}
