import { useCallback, useEffect, useState } from "react";

const TYPES = ["canteen", "library", "laundry"];
const GROUPS = [
  ["eat", "Eat"],
  ["study", "Study"],
  ["laundry", "Laundry"],
];
const EMPTY = { id: "", name: "", type: "canteen", group: "eat", halfLifeMin: "10", capacity: "" };

async function call(token, path, { method = "GET", body } = {}) {
  const r = await fetch(`/api/admin${path}`, {
    method,
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = r.status === 204 ? null : await r.json().catch(() => null);
  return { status: r.status, ok: r.ok, json };
}

const readToken = () => {
  try {
    return sessionStorage.getItem("adminToken") ?? "";
  } catch {
    return "";
  }
};

export default function Admin() {
  const [token, setToken] = useState(readToken);
  const [input, setInput] = useState("");
  const [places, setPlaces] = useState(null); // null = locked / not loaded yet
  const [lockMsg, setLockMsg] = useState("");
  const [form, setForm] = useState(EMPTY);
  const [editing, setEditing] = useState(null); // id being edited, or null when adding
  const [errors, setErrors] = useState({});
  const [message, setMessage] = useState("");
  const [confirming, setConfirming] = useState(null);

  const load = useCallback(async (t) => {
    const r = await call(t, "/places");
    if (r.ok) {
      try {
        sessionStorage.setItem("adminToken", t);
      } catch {}
      setToken(t);
      setPlaces(r.json);
      setLockMsg("");
    } else {
      setPlaces(null);
      try {
        sessionStorage.removeItem("adminToken");
      } catch {}
      setLockMsg(
        r.status === 503
          ? "Admin is switched off on this server. Start it with ADMIN_TOKEN=your-secret set."
          : r.status === 429
            ? "Too many wrong attempts. Try again in a few minutes."
            : "That token isn't right."
      );
    }
  }, []);

  useEffect(() => {
    if (token) load(token);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  function startEdit(p) {
    setEditing(p.id);
    setErrors({});
    setMessage("");
    setForm({
      id: p.id,
      name: p.name,
      type: p.type,
      group: p.group,
      halfLifeMin: String(p.halfLifeMin),
      capacity: p.capacity == null ? "" : String(p.capacity),
    });
  }

  function reset() {
    setEditing(null);
    setForm(EMPTY);
    setErrors({});
  }

  async function save(e) {
    e.preventDefault();
    setMessage("");
    const body = {
      id: form.id.trim(),
      name: form.name,
      type: form.type,
      group: form.group,
      halfLifeMin: form.halfLifeMin === "" ? null : Number(form.halfLifeMin),
      capacity: form.capacity === "" ? null : Number(form.capacity),
    };
    const r = editing
      ? await call(token, `/places/${editing}`, { method: "PUT", body })
      : await call(token, "/places", { method: "POST", body });
    if (r.ok) {
      setMessage(editing ? "Saved." : "Place added.");
      reset();
      load(token);
    } else if (r.status === 401) {
      setPlaces(null);
      setLockMsg("Your session expired. Enter the token again.");
    } else {
      setErrors(r.json?.errors ?? {});
      setMessage(r.json?.errors ? "Please fix the highlighted fields." : "Something went wrong.");
    }
  }

  async function remove(id) {
    if (confirming !== id) return setConfirming(id); // first click asks, second click deletes
    setConfirming(null);
    const r = await call(token, `/places/${id}`, { method: "DELETE" });
    setMessage(r.ok ? "Place deleted." : "Couldn't delete that place.");
    if (editing === id) reset();
    load(token);
  }

  if (places === null) {
    return (
      <main className="page admin">
        <h1>Manage places</h1>
        <form
          className="box lock"
          onSubmit={(e) => {
            e.preventDefault();
            load(input);
          }}
        >
          <label htmlFor="tok">Admin token</label>
          <input id="tok" type="password" autoComplete="off" value={input} onChange={(e) => setInput(e.target.value)} />
          <button type="submit" className="primary">Unlock</button>
          {lockMsg && <p className="form-error" role="alert">{lockMsg}</p>}
        </form>
        <a className="back" href="#/">Back to the board</a>
      </main>
    );
  }

  const field = (key, label, input) => (
    <div className="field">
      <label htmlFor={`f-${key}`}>{label}</label>
      {input}
      {errors[key] && <span className="form-error" role="alert">{errors[key]}</span>}
    </div>
  );

  return (
    <main className="page admin">
      <header className="top">
        <div>
          <h1>Manage places</h1>
          <p className="lede">Changes show up on every open board straight away.</p>
        </div>
        <a className="back" href="#/">Back to the board</a>
      </header>

      <div className="admin-grid">
        <section className="box" aria-label="Places">
          <h2>{places.length} {places.length === 1 ? "place" : "places"}</h2>
          <ul className="place-list">
            {places.map((p) => (
              <li key={p.id}>
                <div>
                  <strong>{p.name}</strong>
                  <span className="meta-line">
                    {p.id} · {p.group} · half-life {p.halfLifeMin} min · {p.capacity ? `${p.capacity} machines` : "crowd levels"}
                  </span>
                </div>
                <div className="row-actions">
                  <button type="button" onClick={() => startEdit(p)}>Edit</button>
                  <button type="button" className={confirming === p.id ? "danger" : ""} onClick={() => remove(p.id)}>
                    {confirming === p.id ? "Really delete?" : "Delete"}
                  </button>
                </div>
              </li>
            ))}
            {places.length === 0 && <li className="empty">No places yet. Add the first one.</li>}
          </ul>
        </section>

        <form className="box" onSubmit={save} noValidate>
          <h2>{editing ? `Edit ${editing}` : "Add a place"}</h2>
          {field("id", "ID (cannot change later)",
            <input id="f-id" value={form.id} onChange={set("id")} disabled={Boolean(editing)} placeholder="e.g. gym" />)}
          {field("name", "Name", <input id="f-name" value={form.name} onChange={set("name")} placeholder="e.g. Campus Gym" />)}
          {field("type", "Type (wording on the report buttons)",
            <select id="f-type" value={form.type} onChange={set("type")}>{TYPES.map((t) => <option key={t}>{t}</option>)}</select>)}
          {field("group", "Group (which chip it belongs to)",
            <select id="f-group" value={form.group} onChange={set("group")}>
              {GROUPS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>)}
          {field("halfLifeMin", "Half-life in minutes (how fast reports go stale)",
            <input id="f-halfLifeMin" inputMode="numeric" value={form.halfLifeMin} onChange={set("halfLifeMin")} />)}
          {field("capacity", "Machines (leave empty for crowd levels 1-5)",
            <input id="f-capacity" inputMode="numeric" value={form.capacity} onChange={set("capacity")} placeholder="e.g. 8" />)}
          <div className="form-actions">
            <button type="submit" className="primary">{editing ? "Save changes" : "Add place"}</button>
            {editing && <button type="button" onClick={reset}>Cancel</button>}
          </div>
          {message && <p className="form-msg" aria-live="polite">{message}</p>}
        </form>
      </div>
    </main>
  );
}
