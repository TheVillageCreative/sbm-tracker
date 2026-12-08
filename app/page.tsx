"use client";

import { useEffect } from "react";
import { startTracker } from "@/lib/tracker";

// The page shell. lib/tracker.ts fills these sections in and keeps them live,
// with the same logic as the original tracker.
export default function Page() {
  useEffect(() => startTracker(), []);

  return (
    <>
      <div id="testbar" hidden>TEST, not live data</div>
      <div className="wrap">
        <header id="top">
          <div className="toprow">
            <h1>Ajuma × SBM reel tracker</h1>
            <div id="authbar" />
          </div>
          <p id="intro">When each reel posts and when its boost runs, December to February.</p>
          <div id="status" role="status">Loading the tracker…</div>
        </header>

        <div id="login" className="modal" hidden />
        <section id="team" className="panel" hidden aria-labelledby="team-h" />

        <section id="alerts" className="panel list" aria-labelledby="alerts-h" hidden>
          <div className="alerthead">
            <h2 id="alerts-h" className="sec-h">New for you</h2>
            <button id="alerts-all" className="btn" type="button">Mark all as seen</button>
          </div>
          <p className="sub" id="alerts-sub" />
          <div id="alertlist" />
        </section>

        <section id="todo" className="panel list" aria-labelledby="todo-h" hidden>
          <h2 id="todo-h" className="sec-h">Needs you</h2>
          <p className="sub" id="todo-sub" />
          <div id="todolist" />
        </section>

        <section id="reviews" className="panel" aria-labelledby="reviews-h" hidden>
          <h2 id="reviews-h" className="sec-h">Videos to review</h2>
          <p className="sub" id="reviews-sub" />
          <div id="reviewempty" className="empty" hidden>No videos to review yet. You&apos;ll get an alert here when the editor sends one.</div>
          <div id="reviewlist" />
        </section>

        <section id="tiles" aria-label="Summary" hidden />

        <div id="lists" hidden>
          <section id="due-panel" className="panel list" aria-labelledby="due-h">
            <h2 id="due-h" className="sec-h">Edits due</h2>
            <p className="sub">Anything not yet approved, soonest deadline first.</p>
            <div id="duelist" />
          </section>
          <section id="next-panel" className="panel list" aria-labelledby="next-h">
            <h2 id="next-h" className="sec-h">Coming up to post</h2>
            <p className="sub">Reels and intros not posted yet, by post date.</p>
            <div id="nextlist" />
          </section>
        </div>

        <section id="calendar" aria-labelledby="cal-h">
          <h2 id="cal-h" className="sec-h">Calendar</h2>
          <p className="sub" id="cal-sub" />
          <div className="legend" id="legend" />
          <div id="cals" />
        </section>

        <section id="budget" className="panel" aria-labelledby="budget-h" hidden>
          <div id="bwrap" />
        </section>

        <section id="series" aria-label="Reels by series" hidden />

        <div id="dialog" className="modal" hidden />
        <div id="toast" role="alert" />
      </div>
    </>
  );
}
