import { useState, useEffect, useRef } from "react";
import { UsersRound, Copy, Check, Plus, RefreshCw } from "lucide-react";
import { Genie } from "./art.tsx";
type Dish = {
  id: string;
  name: string;
  price: number;
  veg_type: string;
  jain_friendly: boolean;
  allergens: string[];
  spice_level: number;
};
type Choices = { restaurant: string; revision: string; dishes: Dish[] };
type Share = { revision: string; expires_at: string; invite?: string };

export function GroupMenu({ invite }: { invite: string }) {
  const [menu, setMenu] = useState<Choices>();
  const [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(""),
    [error, setError] = useState("");
  const lock = useRef(false);
  async function request(d?: Dish) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const r = await fetch("/api/invite/" + (d ? "add" : "menu"), {
        method: "POST",
        credentials: "omit",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          d
            ? { invite, dish_id: d.id, expected_revision: menu!.revision }
            : { invite },
        ),
      });
      if (!r.ok)
        throw Error(
          (await r.json().catch(() => null))?.error ||
            "Unable to load this invitation.",
        );
      setMenu(await r.json());
      if (d)
        setNotice("Added one " + d.name + ". Your host will review the order.");
    } catch (e: any) {
      setMenu(undefined);
      setError(e.message || "Refresh the menu to check availability.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  useEffect(() => {
    void request();
  }, []);
  return (
    <div className="invitePage">
      <header>
        <div className="brand">
          <Genie size={40} />
          Twiggy <b>Genie</b>
        </div>
        <div className="grow" />
        <a href="/">My Genie</a>
      </header>
      <div className="guestMenu">
        <div className="groupLabel">
          <UsersRound size={18} /> Group order
        </div>
        <h1>{menu?.restaurant ?? "Join a shared cart"}</h1>
        <p>
          Pick a dish to add one serving. Only the host can check out. The
          host’s limits apply. Check the listed allergens for yourself before
          adding.
        </p>
        <div className="guestNotice" role="status">
          {notice && (
            <strong>
              <Check size={17} /> {notice}
            </strong>
          )}
          {error && <p className="error">{error}</p>}
          <button disabled={busy} onClick={() => request()}>
            <RefreshCw size={15} />
            {busy ? "Checking…" : "Refresh menu"}
          </button>
        </div>
        {menu && !menu.dishes.length && (
          <p>No more dishes fit the shared cart limits.</p>
        )}
        {menu?.dishes.map((d) => (
          <div className="guestDish" key={d.id}>
            <div>
              <b>{d.name}</b>
              <p>
                {d.veg_type === "veg"
                  ? "Veg"
                  : d.veg_type === "egg"
                    ? "Egg"
                    : "Non-veg"}
                {d.jain_friendly ? " · Jain-friendly" : ""} · Spice{" "}
                {d.spice_level}/5
              </p>
              <small>
                {d.allergens.length
                  ? "Contains " + d.allergens.join(", ").replaceAll("_", " ")
                  : "No allergens listed"}
              </small>
            </div>
            <button
              className="pill"
              disabled={busy}
              aria-label={"Add " + d.name + " ₹" + d.price}
              onClick={() => request(d)}
            >
              <Plus size={15} /> ₹{d.price}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

type HostProps = {
  revision: string;
  disabled: boolean;
  api: (path: string, data?: any, method?: string) => Promise<Response>;
  refresh: () => Promise<void>;
  onStart: () => void;
};
export function HostShare({
  revision,
  disabled,
  api,
  refresh,
  onStart,
}: HostProps) {
  const [active, setActive] = useState<Share | null>(null),
    [locked, setLocked] = useState(false),
    [error, setError] = useState(""),
    [copied, setCopied] = useState(false);
  const [invite, setInvite] = useState(
    sessionStorage.getItem("groupKey") || "",
  );
  const link = location.origin + "/#join=" + invite;
  const generation = useRef(0);
  function remember(value: string) {
    setInvite(value);
    if (value) sessionStorage.setItem("groupKey", value);
    else sessionStorage.removeItem("groupKey");
  }
  useEffect(() => {
    if (locked || disabled) return;
    const run = ++generation.current;
    let timer: number;
    async function check() {
      try {
        const status: Share | null = await (await api("groups")).json();
        if (generation.current !== run) return;
        setActive(status);
        if (!status) {
          remember("");
          return;
        }
        if (String(status.revision) !== revision) await refresh();
        if (generation.current === run) timer = window.setTimeout(check, 4000);
      } catch {
        if (generation.current === run)
          setError("Refresh to check whether sharing is active.");
      }
    }
    void check();
    return () => {
      generation.current++;
      clearTimeout(timer);
    };
  }, [revision, locked, disabled]);
  async function change(close = false) {
    if (disabled || locked) return;
    generation.current++;
    setLocked(true);
    setError("");
    setCopied(false);
    try {
      const data = await (
        await api(
          "groups",
          { expected_revision: revision },
          close ? "DELETE" : "POST",
        )
      ).json();
      remember(data.invite || "");
      setActive(close ? null : data);
      onStart();
    } catch (e: any) {
      setError(e.message);
    } finally {
      await refresh().catch(() => setError("Refresh to check your cart."));
      setLocked(false);
    }
  }
  return (
    <div className={"hostShare" + (active ? " sharing" : "")}>
      {active ? (
        <>
          <div className="groupLabel">
            <UsersRound size={16} /> Group order open
          </div>
          <p>
            Ends at{" "}
            {new Date(active.expires_at).toLocaleTimeString("en-IN", {
              hour: "2-digit",
              minute: "2-digit",
            })}{" "}
            or when you edit or review. Anyone with the link can add dishes.
          </p>
          {invite ? (
            <>
              <input
                aria-label="Group invite link"
                readOnly
                value={link}
                onFocus={(e) => e.target.select()}
              />
              <button
                className="pill"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(link);
                    setCopied(true);
                  } catch {
                    setError("Select the link above to copy it manually.");
                  }
                }}
              >
                {copied ? <Check size={15} /> : <Copy size={15} />}
                {copied ? "Copied" : "Copy link"}
              </button>
            </>
          ) : null}
          <button
            className="clear"
            disabled={disabled || locked}
            onClick={() => change(true)}
          >
            Stop sharing
          </button>
        </>
      ) : (
        <button
          className="pill"
          disabled={disabled || locked}
          onClick={() => change()}
        >
          <UsersRound size={16} />
          Start group order
        </button>
      )}
      {error && (
        <p className="error" role="status">
          {error}
        </p>
      )}
    </div>
  );
}
