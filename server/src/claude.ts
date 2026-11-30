// claude.ts — demander à Claude, via `claude -p` installé sur ce PC (abonnement, ni clé ni API).
//
//  - aucun outil (`--tools ""`), aucun serveur MCP (`--strict-mcp-config`), aucune session gardée ;
//  - réponse JSON imposée par `--json-schema`, lue dans `structured_output` ;
//  - lancé dans un dossier vide (pas de CLAUDE.md de projet), délai borné, une demande à la fois ;
//  - MAX_THINKING_TOKENS=0 (sinon ~15 000 jetons de réflexion et plus d'une minute par réponse).
// S'interdit : inventer une réponse si Claude échoue (l'erreur remonte telle quelle).

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Fonction injectable : le serveur la reçoit, les tests y mettent un faux Claude. */
export type DemandeAnalyse = (systeme: string, message: string, schema: object) => Promise<unknown>;

/** Où trouver `claude` : chemin donné, sinon l'installation standard, sinon le PATH. */
export function claudeExe(given?: string): string {
  if (given) return given;
  const std = path.join(os.homedir(), '.local', 'bin', process.platform === 'win32' ? 'claude.exe' : 'claude');
  return fs.existsSync(std) ? std : 'claude';
}

/** Un appel `claude -p` : renvoie l'objet JSON structuré, ou lève une erreur lisible. */
function lancer(exe: string, cwd: string, log: (m: string) => void, systeme: string, message: string, schema: object, timeoutMs: number): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const args = ['-p', '--model', 'haiku', '--tools', '', '--strict-mcp-config', '--no-session-persistence',
      '--output-format', 'json', '--json-schema', JSON.stringify(schema), '--system-prompt', systeme];
    const child = spawn(exe, args, { cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, MAX_THINKING_TOKENS: '0' } });
    let out = ''; let err = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('Claude n’a pas répondu à temps.')); }, timeoutMs);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => { clearTimeout(timer); reject(new Error(`Impossible de lancer claude : ${e.message}`)); });
    child.on('close', (code) => {
      clearTimeout(timer);
      let res: any;
      try { res = JSON.parse(out); } catch {
        log(`claude -p (code ${code}) : sortie illisible ${(err || out).slice(0, 200)}`);
        reject(new Error('Réponse de Claude illisible.'));
        return;
      }
      log(`claude -p : ${((res.duration_ms || 0) / 1000).toFixed(1)} s (API ${((res.duration_api_ms || 0) / 1000).toFixed(1)} s), ${res.usage?.output_tokens ?? '?'} jetons`);
      if (res.is_error) {
        log(`claude -p : ${String(res.result).slice(0, 200)}`);
        reject(new Error(/auth|login|oauth/i.test(String(res.result))
          ? 'Claude n’est plus connecté sur le PC : lancer « claude /login ».'
          : `Claude a refusé : ${String(res.result).slice(0, 160)}`));
        return;
      }
      if (res.structured_output && typeof res.structured_output === 'object') { resolve(res.structured_output); return; }
      try { resolve(JSON.parse(String(res.result).replace(/^```(?:json)?\s*|\s*```$/g, ''))); } catch {
        reject(new Error('Réponse de Claude illisible.'));
      }
    });
    child.stdin.end(message);
  });
}

/**
 * Fabrique la fonction de demande : file d'attente d'UNE demande à la fois (au plus `fileMax` en attente
 * derrière celle en cours, au-delà : refus immédiat), 90 s par demande.
 */
export function makeDemandeAnalyse(exe: string, log: (m: string) => void, timeoutMs = 90_000, fileMax = 2): DemandeAnalyse {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'calories-claude-'));
  let queue: Promise<unknown> = Promise.resolve();
  let pending = 0;
  return (systeme, message, schema) => {
    if (pending > fileMax) return Promise.reject(new Error('Claude est occupé par d’autres demandes, réessaie dans un instant.'));
    pending++;
    const run = queue.then(() => lancer(exe, cwd, log, systeme, message, schema, timeoutMs));
    queue = run.catch(() => undefined).finally(() => { pending--; });
    return run;
  };
}
