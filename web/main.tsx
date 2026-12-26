import { HostShare, GroupMenu } from "./groups.tsx";
import { mealSuggestion } from "./meal.ts";
import { Sun, UsersRound } from "lucide-react";
import { useEffect, useState, useRef, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import {
  ShoppingBag,
  ArrowUp,
  ArrowUpRight,
  ChevronDown,
  MapPin,
  Mic,
  Send,
  SlidersHorizontal,
  UserRound,
  Leaf,
  Flame,
  Clock3,
  IndianRupee,
  Plus,
  Check,
  X,
  Volume2,
  VolumeOff,
  History,
  ChevronRight,
  ShieldCheck,
  LoaderCircle,
  AudioLines,
} from "lucide-react";
import { Genie, Basket } from "./art.tsx";
const spicy =
  "https://images.unsplash.com/photo-1585937421612-70a008356fbe?w=560&q=82";
const light =
  "https://images.unsplash.com/photo-1589301760014-d929f3979dbc?w=560&q=82";
const sweet =
  "https://images.unsplash.com/photo-1606313564200-e75d5e30476c?w=560&q=82";
import font from "@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2";
const cards = [
  [spicy, "Something spicy", "Spicy veg under ₹300"],
  [light, "South Indian", "Find me a light South Indian breakfast"],
  [sweet, "A sweet treat", "A dessert under ₹200"],
];
type Profile = {
  city: string;
  diet: string;
  allergens: string[];
  budget: number;
  address?: { label: string; lat: number; lng: number };
};
const defaults: Profile = {
  city: "Bengaluru",
  diet: "veg",
  allergens: [],
  budget: 500,
};
const diets: Record<string, string> = {
  veg: "Vegetarian",
  nonveg: "Non-veg",
  jain: "Jain",
  eggetarian: "Eggetarian",
};
const cities = ["Bengaluru", "Delhi", "Mumbai", "Pune", "Chennai", "Hyderabad"];
const empty = {
  revision: "0",
  items: [] as {
    name: string;
    quantity: number;
    unit_price: number;
    dish_id: string;
  }[],
  total: 0,
  eta: 0,
};
const auth = () => sessionStorage.getItem("twiggy") || "";
async function api(path: string, data?: any, method = data ? "POST" : "GET") {
  const res = await fetch("/api/" + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + auth(),
    },
    body: data ? JSON.stringify(data) : undefined,
  });
  if (!res.ok) {
    if (res.status === 401 && path !== "auth/login") {
      sessionStorage.clear();
      location.reload();
    }
    throw Error(
      (await res.json().catch(() => ({}))).error ||
        (
          {
            401: "Check your email and password.",
            409: "This email already has an account.",
            429: "Please wait a minute and try again.",
          } as any
        )[res.status] ||
        "Please check your details and try again.",
    );
  }
  return res;
}
async function events(res: Response, cb: (name: string, value: any) => void) {
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let text = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    text += value;
    const frames = text.split("\n\n");
    text = frames.pop()!;
    for (const f of frames)
      if (f.startsWith("event: ")) {
        const [type, payload] = f.split("\n");
        cb(type.slice(7), JSON.parse(payload.slice(6)));
      }
  }
}
type Turn = {
  q: string;
  text: string;
  tools: string[];
  approval?: string;
  kind?: string;
  retired?: boolean;
  alternative?: { name: string };
  provider?: string;
  preview?: { expires: string; revision?: string };
};
function App() {
  const [profile, P] = useState<Profile>(defaults),
    [cart, C] = useState(empty),
    [draft, D] = useState(""),
    [turns, T] = useState<Turn[]>([]),
    [sending, S] = useState(false),
    [dialog, M] = useState(""),
    [err, E] = useState(""),
    [voice, V] = useState(false),
    [mic, R] = useState(false),
    [order, O] = useState(sessionStorage.getItem("order") || ""),
    [status, H] = useState("");
  const bottom = useRef<HTMLDivElement>(null),
    busy = useRef(false);
  const account = !!sessionStorage.getItem("account");
  const latest = turns.at(-1);
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    const tick = setInterval(() => setClock(Date.now()), 15000);
    return () => clearInterval(tick);
  }, []);
  const [mealLabel, mealText] = mealSuggestion(new Date(clock));
  const canApprove =
    latest?.approval &&
    latest.preview &&
    Date.parse(latest.preview.expires) > clock &&
    (!latest.preview.revision || latest.preview.revision === cart.revision);
  useEffect(() => {
    const onFocus = () => {
      if (auth() && !busy.current)
        refresh().catch(() => E("Unable to refresh your cart."));
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);
  async function refresh() {
    if (auth()) {
      const next = await (await api("cart")).json();
      C((old) =>
        BigInt(next.revision) >= BigInt((old as any).revision ?? 0)
          ? next
          : old,
      );
    }
  }
  useEffect(() => {
    if (auth())
      api("profile")
        .then((r) => r.json())
        .then((u) => P(u.profile))
        .then(refresh)
        .catch((e) => E(e.message));
  }, []);
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [turns, status]);
  useEffect(() => {
    if (!order) return;
    const controller = new AbortController();
    let terminal = false;
    async function follow() {
      for (
        let attempt = 0;
        attempt < 4 && !terminal && !controller.signal.aborted;
        attempt++
      ) {
        if (attempt) await new Promise((r) => setTimeout(r, 1500 * attempt));
        await fetch("/api/live/" + order, {
          headers: { Authorization: "Bearer " + auth() },
          signal: controller.signal,
        })
          .then((r) =>
            events(r, (_, v) => {
              if (controller.signal.aborted) return;
              terminal = ["CANCELLED", "DELIVERED"].includes(v);
              H((last) =>
                ["CANCELLED", "DELIVERED"].includes(last) ? last : v,
              );
            }),
          )
          .catch(() => {});
      }
    }
    void follow();
    return () => controller.abort();
  }, [order]);
  async function guest(p: Profile) {
    const { token } = await (await api("eval/token", p)).json();
    sessionStorage.setItem("twiggy", token);
  }
  async function send(q: string) {
    q = q.trim();
    if (!q || busy.current) return;
    busy.current = true;
    S(true);
    M("");
    D("");
    E("");
    const turn: Turn = { q, text: "", tools: [] };
    const paint = () => T([...turns, { ...turn }]);
    paint();
    try {
      if (!auth()) await guest(profile);
      const r = await api("chat", {
        text: q,
        approval: canApprove ? latest?.approval : undefined,
      });
      let done = false;
      await events(r, (name, v) => {
        if (name === "tool") turn.tools.push(v);
        if (name === "inference")
          turn.provider =
            v.provider === "groq"
              ? "Groq search hints"
              : "Local search planner";
        if (name === "chunk") turn.text += v;
        if (name === "done") {
          done = true;
          Object.assign(turn, v);
          if (v.order) {
            if (v.kind === "placed") H("PLACED");
            sessionStorage.setItem("order", v.order);
            O(v.order);
            if (v.text.includes("cancelled")) H("CANCELLED");
          }
          if (voice && window.speechSynthesis) {
            speechSynthesis.cancel();
            speechSynthesis.speak(new SpeechSynthesisUtterance(v.text));
          }
        }
        paint();
      });
      if (!done)
        throw Error(
          "The connection stopped. Review your cart before retrying.",
        );
    } catch (e: any) {
      turn.text = e.message;
      paint();
    } finally {
      try {
        await refresh();
      } catch {
        E("Cart unavailable. Refresh to check its state.");
      }
      busy.current = false;
      S(false);
    }
  }
  function listen() {
    const SR =
      (window as any).SpeechRecognition ||
      (window as any).webkitSpeechRecognition;
    if (!SR) {
      E("Voice input needs a browser with speech recognition. Try Chrome.");
      return;
    }
    const rec = new SR();
    rec.lang = "en-IN";
    rec.onresult = (e: any) => D(e.results[0][0].transcript);
    rec.onend = () => R(false);
    rec.onerror = () =>
      E("Microphone unavailable. Check permission or type your message.");
    R(true);
    rec.start();
  }
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    E("");
    const f = new FormData(e.currentTarget);
    try {
      if (dialog === "prefs") {
        const p: Profile = {
          city: String(f.get("city")),
          budget: Number(f.get("budget")),
          diet: String(f.get("diet")),
          allergens: f.getAll("allergen").map(String),
        };
        const label = String(f.get("label") || "").trim();
        if (label)
          p.address = {
            label,
            lat: Number(f.get("lat")),
            lng: Number(f.get("lng")),
          };
        if (label && (!f.get("lat") || !f.get("lng")))
          throw Error("Enter both coordinates for a custom address.");
        if (!auth()) await guest(p);
        else await api("profile", p, "PUT");
        P(p);
        T([]);
        C(empty);
        M("");
      } else {
        const credentials = {
          email: f.get("email"),
          password: f.get("password"),
        };
        const signup = dialog === "signup";
        const { token } = await (
          await api(
            signup ? "auth/signup" : "auth/login",
            signup ? { ...credentials, profile } : credentials,
          )
        ).json();
        sessionStorage.clear();
        sessionStorage.setItem("twiggy", token);
        sessionStorage.setItem("account", "1");
        location.reload();
      }
    } catch (e: any) {
      E(e.message);
    }
  }
  function open(d: string) {
    E("");
    M(d);
  }
  const btn = (q: string, label: string) => (
    <button className="pill" disabled={sending} onClick={() => send(q)}>
      {label}
    </button>
  );
  const active = ["PLACED", "ACCEPTED"].includes(status);
  const tracking = status && (
    <div className="tracking">
      <Clock3 size={16} /> Order · {status.toLowerCase().replaceAll("_", " ")}
      {active && (
        <button disabled={sending} onClick={() => send("Cancel order")}>
          Cancel
        </button>
      )}
    </div>
  );
  return (
    <>
      <style>
        {"@font-face{font-family:Manrope;font-weight:200 800;src:url(" +
          font +
          ")} "}
      </style>
      <header>
        <div className="brand">
          <Genie size={45} />
          Twiggy <b>Genie</b>
        </div>
        <button
          className="location"
          disabled={sending}
          onClick={() => open("prefs")}
        >
          <MapPin size={17} />
          {profile.city}
          <ChevronDown size={14} />
        </button>
        <div className="grow" />
        <button
          aria-label="View cart"
          className="mobile"
          onClick={() => M("cart")}
        >
          <ShoppingBag />
          {cart.items.reduce((n, i) => n + i.quantity, 0)}
        </button>
        <button
          className="login"
          disabled={sending}
          onClick={() => open(account ? "account" : "login")}
        >
          <UserRound size={17} />
          {account ? "Account" : "Sign in"}
        </button>
      </header>
      <main>
        <section>
          <div className="thread">
            {!turns.length && !status ? (
              <div className="hero">
                <Genie size={110} />
                <h1>
                  What are you <em>craving?</em>
                </h1>
                <p>
                  Tell me your mood, budget or dietary needs. I’ll find a match.
                </p>
                <div className="cards">
                  {cards.map(([src, title, q]) => (
                    <button key={q} onClick={() => send(q)}>
                      <img src={src} alt="" />
                      <span>
                        {title}
                        <ArrowUpRight size={17} />
                      </span>
                    </button>
                  ))}
                </div>
                <div className="suggest">
                  <button
                    disabled={sending}
                    onClick={() => send("Find something vegetarian under ₹250")}
                  >
                    <IndianRupee />
                    Under ₹250
                  </button>
                  <button onClick={() => send("Vegetarian food in 25 minutes")}>
                    <Clock3 />
                    Within 25 min
                  </button>
                  <button
                    title="Suggested for the current time in India"
                    onClick={() => send(mealText)}
                  >
                    <Sun />
                    {mealLabel}
                  </button>
                  <button onClick={() => send("My usual")}>
                    <History />
                    My usual
                  </button>
                </div>
              </div>
            ) : (
              <div className="history">
                {turns.map((turn, i) => (
                  <article key={i}>
                    <div className="bubble">{turn.q}</div>
                    <div className="answer">
                      <Genie size={37} />
                      <div>
                        <b>Genie</b>
                        {turn.tools.length > 0 && (
                          <details>
                            <summary>
                              {turn.tools.length} tool{" "}
                              {turn.tools.length === 1 ? "call" : "calls"}{" "}
                              <ChevronRight size={13} />
                            </summary>
                            {turn.provider && <p>{turn.provider}</p>}
                            {turn.tools.map((t, j) => (
                              <code key={j}>
                                {j + 1} · {t}
                              </code>
                            ))}
                          </details>
                        )}
                        <p>{turn.text || "Checking your options…"}</p>
                        {turn.retired && (
                          <small className="groupHint">
                            Previous preview closed. Review the cart for an
                            updated total.
                          </small>
                        )}
                        {turn === latest && !sending && turn.alternative && (
                          <div className="actions">
                            {btn(
                              turn.alternative.name,
                              "Preview " + turn.alternative.name,
                            )}
                          </div>
                        )}
                        {turn === latest &&
                          !sending &&
                          turn.approval &&
                          !canApprove &&
                          cart.items.length > 0 && (
                            <div className="actions">
                              {btn("Review cart", "Refresh preview")}
                            </div>
                          )}
                        {turn === latest && canApprove && !sending && (
                          <div className="actions">
                            <button
                              className="primary"
                              onClick={() => send("Yes")}
                            >
                              Yes, confirm
                            </button>
                            {btn("No", "No thanks")}
                            {btn("Make it two", "Make it two")}
                          </div>
                        )}
                        {turn === latest &&
                          turn.kind === "question" &&
                          turn.text.includes("mood") && (
                            <div className="actions">
                              {btn("Something spicy", "Spicy")}
                              {btn("A mild lunch", "Mild")}
                              {btn("A sweet dessert", "Sweet")}
                            </div>
                          )}
                      </div>
                    </div>
                  </article>
                ))}
                {tracking}
                <div ref={bottom} />
              </div>
            )}
          </div>
          <div className="dock">
            {err && !dialog && <p className="error">{err}</p>}
            <form
              className="composer"
              onSubmit={(e) => {
                e.preventDefault();
                send(draft);
              }}
            >
              <input
                maxLength={500}
                aria-label="Ask Genie"
                value={draft}
                placeholder="Ask Genie for a dish, cuisine or craving…"
                onChange={(e) => D(e.target.value)}
              />
              <button
                type="button"
                aria-label="Voice input"
                title="Dictate a message"
                onClick={listen}
              >
                {mic ? <AudioLines color="#f65c24" /> : <Mic />}
              </button>
              <button
                type="submit"
                aria-label="Send message"
                disabled={sending || !draft.trim()}
              >
                {sending ? <LoaderCircle /> : <ArrowUp />}
              </button>
            </form>
            <div className="caption">
              <ShieldCheck size={14} /> You’ll always confirm before an order is
              placed.
              <button
                aria-label="Read replies aloud"
                title="Read replies aloud"
                onClick={() => {
                  V(!voice);
                  window.speechSynthesis?.cancel();
                }}
              >
                {voice ? <Volume2 size={16} /> : <VolumeOff size={16} />}
              </button>
            </div>
          </div>
        </section>
        <aside className={dialog === "cart" ? "show" : ""}>
          <div className="cartTitle">
            <ShoppingBag size={21} />
            Your cart{" "}
            <small>{cart.items.reduce((n, i) => n + i.quantity, 0)}</small>
            <button
              aria-label="Close cart"
              className="mobile"
              onClick={() => M("")}
            >
              <X />
            </button>
          </div>
          {!cart.items.length ? (
            <div className="nothing">
              <Basket />
              <h3>Your cart is empty</h3>
              <p>
                Tell Genie what you’d like and your picks will show up here.
              </p>
              <small className="groupHint">
                <UsersRound size={15} /> Add a dish to start a group order.
              </small>
            </div>
          ) : (
            <div className="filled">
              {cart.items.map((i) => (
                <div className="row" key={i.dish_id}>
                  <span>
                    {i.quantity} × {i.name}
                  </span>
                  <b>₹{i.quantity * i.unit_price}</b>
                </div>
              ))}
              <div className="row">
                <b>Total</b>
                <b>₹{cart.total}</b>
              </div>
              <p>Estimated delivery · {cart.eta} min</p>
              <HostShare
                revision={cart.revision}
                disabled={sending}
                api={api}
                refresh={refresh}
                onStart={() =>
                  T((old) =>
                    old.map((turn, i) =>
                      i === old.length - 1 && turn.approval
                        ? { ...turn, approval: undefined, retired: true }
                        : turn,
                    ),
                  )
                }
              />
              <button
                className="primary"
                disabled={sending}
                onClick={() => send("Review cart")}
              >
                Review order
              </button>
              <button
                className="clear"
                disabled={sending}
                onClick={() => send("Clear cart")}
              >
                Clear cart
              </button>
            </div>
          )}
          <div className="pref">
            <button disabled={sending} onClick={() => open("prefs")}>
              <SlidersHorizontal size={17} />
              Food preferences <span>Edit</span>
            </button>
            <div className="tags">
              <span>
                <Leaf size={14} />
                {diets[profile.diet]}
              </span>
              <span>₹{profile.budget} budget</span>
              {profile.allergens.map((a) => (
                <span key={a}>No {a.replace("_", " ")}</span>
              ))}
            </div>
          </div>
        </aside>
      </main>
      {dialog && dialog !== "cart" && (
        <div className="back" onClick={() => M("")}>
          <form
            className="modal"
            onClick={(e) => e.stopPropagation()}
            onSubmit={save}
          >
            <button
              type="button"
              aria-label="Close"
              className="close"
              onClick={() => M("")}
            >
              <X />
            </button>
            <h2>
              {
                {
                  login: "Welcome back",
                  signup: "Create account",
                  account: "Your account",
                  prefs: "Food preferences",
                }[dialog]
              }
            </h2>
            {dialog === "prefs" ? (
              <>
                <label>
                  Delivery city
                  <select name="city" defaultValue={profile.city}>
                    {cities.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </label>
                <details>
                  <summary>Custom address · optional</summary>
                  <input
                    name="label"
                    placeholder="Street address"
                    defaultValue={
                      profile.address?.label.endsWith(" centre")
                        ? ""
                        : profile.address?.label
                    }
                  />
                  <input
                    name="lat"
                    placeholder="Latitude"
                    type="number"
                    min="-90"
                    max="90"
                    step="any"
                    defaultValue={profile.address?.lat}
                  />
                  <input
                    name="lng"
                    placeholder="Longitude"
                    type="number"
                    min="-180"
                    max="180"
                    step="any"
                    defaultValue={profile.address?.lng}
                  />
                </details>
                <label>
                  Diet
                  <select name="diet" defaultValue={profile.diet}>
                    {Object.entries(diets).map(([k, v]) => (
                      <option value={k} key={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Budget in rupees
                  <input
                    type="number"
                    min="1"
                    max="1000000"
                    required
                    name="budget"
                    defaultValue={profile.budget}
                  />
                </label>
                <b>Allergens to avoid</b>
                <div className="allergens">
                  {[
                    "peanut",
                    "tree_nut",
                    "soy",
                    "dairy",
                    "egg",
                    "gluten",
                    "shellfish",
                  ].map((a) => (
                    <label key={a}>
                      <input
                        type="checkbox"
                        name="allergen"
                        value={a}
                        defaultChecked={profile.allergens.includes(a)}
                      />
                      {a.replace("_", " ")}
                    </label>
                  ))}
                </div>
                <p>
                  Uses the city centre unless you enter coordinates. Allergen
                  checks rely on menu labels. Saving clears your cart and chat.
                </p>
                <button className="primary">Save preferences</button>
              </>
            ) : dialog === "account" ? (
              <>
                <button type="button" onClick={() => open("prefs")}>
                  Edit preferences
                </button>
                <button
                  type="button"
                  className="primary"
                  onClick={async () => {
                    await api("logout", {});
                    sessionStorage.clear();
                    location.reload();
                  }}
                >
                  Sign out
                </button>
              </>
            ) : (
              <>
                <p>
                  Save your preferences and reorder past favourites. Guest carts
                  stay separate.
                </p>
                <label>
                  Email
                  <input
                    name="email"
                    type="email"
                    autoComplete="email"
                    required
                  />
                </label>
                <label>
                  Password
                  <input
                    name="password"
                    autoComplete={
                      dialog === "login" ? "current-password" : "new-password"
                    }
                    type="password"
                    minLength={10}
                    placeholder="At least 10 characters"
                    required
                  />
                </label>
                <button className="primary">
                  {dialog === "login" ? "Sign in" : "Create account"}
                </button>
                <button
                  type="button"
                  onClick={() => open(dialog === "signup" ? "login" : "signup")}
                >
                  {dialog === "signup"
                    ? "Already registered? Sign in"
                    : "New to Twiggy? Create an account"}
                </button>
              </>
            )}
            {err && <p className="error">{err}</p>}
          </form>
        </div>
      )}
    </>
  );
}
const root = createRoot(document.getElementById("root")!);
function renderRoute() {
  const invite = location.hash.match(/^#join=([a-f0-9]{64})$/)?.[1];
  root.render(
    invite ? (
      <>
        <style>
          {"@font-face{font-family:Manrope;font-weight:200 800;src:url(" +
            font +
            ")}"}
        </style>
        <GroupMenu key={invite} invite={invite} />
      </>
    ) : (
      <App />
    ),
  );
}
window.addEventListener("hashchange", renderRoute);
renderRoute();
