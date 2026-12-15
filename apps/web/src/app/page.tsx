"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";

const api = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";
type Workspace = { id: string; name: string };
type IndexedDocument = { id: string; filename: string; status: string };
type Citation = { document_id: string; chunk_id: string; filename: string; metadata: { page?: number } };
type Answer = { answer: string; citations: Citation[] };

async function request<T>(path: string, init: RequestInit = {}, token?: string): Promise<T> {
  const headers = new Headers(init.headers);
  if (typeof init.body === "string") headers.set("Content-Type", "application/json");
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const response = await fetch(api + path, { ...init, credentials: "include", headers });
  if (response.status === 204) return undefined as T;
  const body = await response.json();
  if (!response.ok) throw new Error(body.message || "The request failed.");
  return body as T;
}

async function streamAnswer(path: string, body: string, token: string, render: (answer: Answer) => void) {
  const response = await fetch(api + path, {
    method: "POST", body, credentials: "include",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, Accept: "text/event-stream" },
  });
  if (!response.ok || !response.body || !response.headers.get("Content-Type")?.startsWith("text/event-stream")) {
    const message = (await response.json().catch(() => ({}))).message;
    throw new Error(message || "Could not start the answer stream.");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  let answer = "";
  let citations: Citation[] = [];
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) throw new Error("The answer stream ended before completion.");
      pending += decoder.decode(next.value, { stream: true });
      let end: number;
      while ((end = pending.indexOf("\n\n")) >= 0) {
        const frame = pending.slice(0, end);
        pending = pending.slice(end + 2);
        const event = frame.split("\n").find(line => line.startsWith("event:"))?.slice(6).trim();
        const data = frame.split("\n").filter(line => line.startsWith("data:")).map(line => line.slice(5)).join("\n");
        if (!data) continue;
        const payload = JSON.parse(data);
        if (event === "error") throw new Error(payload.message);
        if (event === "token") answer += payload.text;
        if (event === "citations") citations = payload.citations;
        if (event === "done") return;
        render({ answer, citations });
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export default function Home() {
  const [token, setToken] = useState("");
  const [checking, setChecking] = useState(true);
  const [register, setRegister] = useState(false);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [workspace, setWorkspace] = useState("");
  const [documents, setDocuments] = useState<IndexedDocument[]>([]);
  const [answer, setAnswer] = useState<Answer>();
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    request<{ accessToken: string }>("/api/auth/refresh", { method: "POST" })
      .then(({ accessToken }) => setToken(accessToken))
      .catch(() => {})
      .finally(() => setChecking(false));
  }, []);

  useEffect(() => {
    if (!token) return;
    let active = true;
    request<Workspace[]>("/api/workspaces", {}, token)
      .then(list => {
        if (!active) return;
        setWorkspaces(list);
        setWorkspace(current => current || list[0]?.id || "");
      })
      .catch(error => { if (active) setError(error.message); });
    const refresh = setTimeout(() => {
      request<{ accessToken: string }>("/api/auth/refresh", { method: "POST" })
        .then(({ accessToken }) => { if (active) setToken(accessToken); })
        .catch(() => { if (active) setToken(""); });
    }, 13 * 60 * 1000);
    return () => { active = false; clearTimeout(refresh); };
  }, [token]);

  const workspacePath = `/api/workspaces/${workspace}`;

  useEffect(() => {
    if (!token || !workspace) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const list = await request<IndexedDocument[]>(workspacePath + "/documents", { signal: controller.signal }, token);
        if (!controller.signal.aborted) setDocuments(list);
      } catch (error) {
        if (!controller.signal.aborted) setError((error as Error).message);
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(poll, 2000);
      }
    }
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [token, workspace, workspacePath]);

  const act = useCallback(async (label: string, operation: () => Promise<void>) => {
    setPending(label);
    setError("");
    try { await operation(); }
    catch (error) { setError((error as Error).message); }
    finally { setPending(""); }
  }, []);

  function choose(id: string) {
    setWorkspace(id);
    setDocuments([]);
    setAnswer(undefined);
  }

  function authenticate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = JSON.stringify(Object.fromEntries(new FormData(event.currentTarget)));
    void act(register ? "Creating account…" : "Signing in…", async () => {
      if (register) await request("/api/auth/register", { method: "POST", body });
      const login = await request<{ accessToken: string }>("/api/auth/login", { method: "POST", body });
      setToken(login.accessToken);
    });
  }

  function createWorkspace(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const body = JSON.stringify(Object.fromEntries(new FormData(form)));
    void act("Creating workspace…", async () => {
      const created = await request<Workspace>("/api/workspaces", { method: "POST", body }, token);
      setWorkspaces(list => [...list, created]);
      choose(created.id);
      form.reset();
    });
  }

  function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const body = new FormData(form);
    void act("Uploading document…", async () => {
      const file = body.get("file");
      if (file instanceof File && file.size > 20 * 1024 * 1024) throw new Error("File exceeds the 20 MB limit.");
      if (file instanceof File && file.name.toLowerCase().endsWith(".txt") && !file.type) {
        body.set("file", new File([file], file.name, { type: "text/plain" }));
      }
      const document = await request<IndexedDocument>(workspacePath + "/documents", { method: "POST", body }, token);
      setDocuments(list => list.some(item => item.id === document.id) ? list : [document, ...list]);
      form.reset();
    });
  }

  function ask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = JSON.stringify(Object.fromEntries(new FormData(event.currentTarget)));
    setAnswer(undefined);
    void act("Searching documents…", async () => {
      try { await streamAnswer(workspacePath + "/chat", body, token, setAnswer); }
      catch (error) { setAnswer(undefined); throw error; }
    });
  }

  if (checking) return <main className="mx-auto max-w-3xl p-8">Checking session…</main>;

  return (
    <main className="mx-auto max-w-3xl space-y-8 p-6 sm:p-10">
      <header className="flex items-center justify-between gap-4">
        <h1 className="text-3xl font-semibold">IntelliSearch</h1>
        {token && <button disabled={!!pending} onClick={() => void act("Signing out…", async () => {
          await request("/api/auth/logout", { method: "POST" });
          choose("");
          setWorkspaces([]);
          setToken("");
        })}>Sign out</button>}
      </header>
      {error && <p role="alert" className="rounded border border-red-500 p-3">{error}</p>}
      {pending && <p role="status">{pending}</p>}
      {!token ? (
        <section className="space-y-4">
          <h2 className="text-xl font-semibold">{register ? "Create an account" : "Sign in"}</h2>
          <form onSubmit={authenticate} className="grid max-w-sm gap-3">
            {register && <label>Name<input name="name" required maxLength={100} autoComplete="name" /></label>}
            <label>Email<input name="email" type="email" required autoComplete="email" /></label>
            <label>Password<input name="password" type="password" required minLength={register ? 8 : undefined}
              autoComplete={register ? "new-password" : "current-password"} /></label>
            <button disabled={!!pending}>{register ? "Register" : "Sign in"}</button>
          </form>
          <button type="button" disabled={!!pending} onClick={() => { setError(""); setRegister(!register); }}>
            {register ? "Use an existing account" : "Create an account"}
          </button>
        </section>
      ) : (
        <>
          <section className="space-y-3">
            <h2 className="text-xl font-semibold">Workspaces</h2>
            {workspaces.length > 0 && <label>Active workspace
              <select value={workspace} disabled={!!pending} onChange={event => choose(event.target.value)}>
                {workspaces.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select></label>}
            <form className="flex items-end gap-2" onSubmit={createWorkspace}>
              <label className="flex-1">New workspace name<input name="name" required maxLength={100} /></label>
              <button disabled={!!pending}>Create</button>
            </form>
          </section>
          {workspace && <>
            <section className="space-y-3">
              <h2 className="text-xl font-semibold">Documents</h2>
              <form className="flex flex-wrap items-end gap-2" onSubmit={upload}>
                <label>PDF, DOCX, TXT or MD up to 20 MB<input name="file" type="file" accept=".pdf,.docx,.txt,.md" required /></label>
                <button disabled={!!pending}>Upload</button>
              </form>
              {documents.length ? <ul className="divide-y rounded border">
                {documents.map(document => <li className="flex justify-between gap-4 p-3" key={document.id}>
                  <span className="break-all">{document.filename}</span><span role="status">{document.status}</span>
                </li>)}
              </ul> : <p>No documents in this workspace.</p>}
            </section>
            <section className="space-y-3">
              <h2 className="text-xl font-semibold">Ask your documents</h2>
              <form className="grid gap-2" onSubmit={ask}>
                <label>Question<textarea name="message" rows={3} required maxLength={4000} /></label>
                <button disabled={!!pending}>Ask</button>
              </form>
              {answer && <article aria-live="polite" className="space-y-3 rounded border p-4">
                <p className="whitespace-pre-wrap">{answer.answer}</p>
                {!!answer.citations.length && <ul className="space-y-2">
                  {answer.citations.map(citation => <li key={citation.chunk_id}>
                    {citation.filename}{citation.metadata.page ? ` · Page ${citation.metadata.page}` : ""}
                    <div className="break-all text-sm">Document {citation.document_id}</div>
                    <div className="break-all text-sm">Chunk {citation.chunk_id}</div>
                  </li>)}
                </ul>}
              </article>}
            </section>
          </>}
        </>
      )}
    </main>
  );
}
