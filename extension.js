const vscode = require('vscode');
const path = require('path');
const { execFile } = require('child_process');

let idleInterval = null;
let lastActivityTime = Date.now();
const prevErrorCounts = new Map();
const lastShown = { roast: 0, praise: 0, idle: 0 };

function now() {
    return Date.now();
}

function getConfig() {
    const cfg = vscode.workspace.getConfiguration('chaOS');
    return {
        idleTimeoutSec: Math.max(5, cfg.get('idleTimeoutSec', 30)),
        enableRoast: cfg.get('enableRoast', true),
        minShowIntervalMs: Math.max(2000, cfg.get('minShowIntervalMs', 5000)),
        // Added configurable Python Path and increased default timeout
        pythonPath: cfg.get('pythonPath', 'python'),
        pythonTimeoutMs: Math.max(5000, cfg.get('pythonTimeoutMs', 15000)) // Increased default to 15s
    };
}

// --- fallback messages if AI not available ---
const roastMessages = [
    "You call that code? My toaster has better structure.",
    "Syntax error? Nah, it's modern art.",
    "Did you mean to break everything or is this a happy accident?"
];
const praiseMessages = [
    "Nice! Clean and tidy — keep it up.",
    "No errors detected. Your keyboard thanks you.",
    "Syntax gremlins defeated. Victory dance time."
];
const idleMessages = [
    "Taking a break? Don't forget to stretch.",
    "Idle detected — caffeine or nap?",
    "I'll hold the fort. Come back wiser."
];

function choose(arr) {
    return arr[Math.floor(Math.random() * arr.length)];
}

function extractSnippet(text, range) {
    try {
        const lines = text.split(/\r?\n/);
        const startLine = range.start.line;
        const endLine = range.end.line;
        const snippetLines = lines.slice(startLine, endLine + 1);
        if (startLine === endLine) {
            const line = snippetLines[0] || '';
            return line.slice(range.start.character, range.end.character);
        }
        snippetLines[0] = (snippetLines[0] || '').slice(range.start.character);
        const lastIdx = snippetLines.length - 1;
        snippetLines[lastIdx] = (snippetLines[lastIdx] || '').slice(0, range.end.character);
        return snippetLines.join('\n');
    } catch (e) {
        return null;
    }
}

async function getMessageFromPython(mode, payload) {
    const cfg = getConfig();
    // Use configurable path, falling back to 'python' if not set
    const pythonPath = cfg.pythonPath; 
    const scriptPath = path.join(__dirname, 'chaOS_core', 'chaOS.py');
    // Use configurable timeout (default 15s)
    const timeout = cfg.pythonTimeoutMs; 

    // Safety check for Python path before attempting execution
    if (!pythonPath) {
        vscode.window.showErrorMessage('chaOS: Python path is not configured. Please set chaOS.pythonPath in settings.');
        return null;
    }

    return new Promise((resolve) => {
        const options = {
            cwd: path.join(__dirname, 'chaOS_core'), 
            timeout,
        };

        const child = execFile(pythonPath, [scriptPath, mode], options, (err, stdout, stderr) => {
            if (err) {
                // Log command error details
                console.error(`[chaOS] Python command failed: ${err.message}. Path: ${pythonPath}. Script: ${scriptPath}. Mode: ${mode}`);
                
                // If the error message contains 'timeout', inform the user
                if (err.message.includes('timeout')) {
                    console.error(`[chaOS] The Python script timed out after ${timeout}ms. Consider increasing the 'chaOS.pythonTimeoutMs' setting.`);
                }
                
                return resolve(null);
            }

            if (stderr && stderr.trim()) {
                console.error(`[chaOS stderr]: ${stderr}`);
            }

            try {
                const out = stdout ? stdout.trim() : '';
                if (!out) return resolve(null);
                const parsed = JSON.parse(out);
                if (parsed && parsed.message) return resolve(parsed.message);
                return resolve(null);
            } catch (e) {
                console.error(`[chaOS] Failed to parse Python output:`, e, stdout);
                return resolve(null);
            }
        });

        // send diagnostics payload to Python
        if (mode === "diagnostics" && payload && child.stdin) {
            try {
                child.stdin.write(JSON.stringify(payload));
                child.stdin.end();
            } catch (e) {
                console.error(`[chaOS] Failed to send payload:`, e);
            }
        }
    });
}

async function showRoast(payload) {
    const cfg = getConfig();
    if (!cfg.enableRoast) return;
    if (now() - lastShown.roast < cfg.minShowIntervalMs) return;
    lastShown.roast = now();

    const ai = await getMessageFromPython('diagnostics', payload);
    const text = ai || choose(roastMessages);
    vscode.window.showErrorMessage(`🔥 ${text}`);
}

async function showPraise() {
    if (now() - lastShown.praise < getConfig().minShowIntervalMs) return;
    lastShown.praise = now();

    const ai = await getMessageFromPython('praise');
    const text = ai || choose(praiseMessages);
    vscode.window.showInformationMessage(`✅ ${text}`);
}

async function showIdle() {
    if (now() - lastShown.idle < getConfig().minShowIntervalMs) return;
    lastShown.idle = now();

    const ai = await getMessageFromPython('idle');
    const text = ai || choose(idleMessages);
    vscode.window.showWarningMessage(`🌿 ${text}`);
}

async function loadMessagesFromPython() {
    const cfg = getConfig();
    const pythonPath = cfg.pythonPath; 
    const scriptPath = path.join(__dirname, 'chaOS_core', 'chaOS.py');
    const timeout = cfg.pythonTimeoutMs; 

    if (!pythonPath) return false;

    return new Promise((resolve) => {
        execFile(
            pythonPath,
            [scriptPath, 'messages'],
            { cwd: path.join(__dirname, 'chaOS_core'), timeout },
            (err, stdout, stderr) => {
                if (err) {
                    console.error(`[chaOS] Message load failed: ${err.message}`);
                    return resolve(false);
                }
                if (stderr && stderr.trim()) {
                    console.error(`[chaOS stderr during load]: ${stderr}`);
                    // Still try to resolve, as stderr might contain non-critical warnings
                }

                try {
                    const out = (stdout || '').trim();
                    if (!out) return resolve(false);
                    const parsed = JSON.parse(out);
                    if (parsed) {
                        if (Array.isArray(parsed.roast)) {
                            roastMessages.length = 0;
                            parsed.roast.forEach(m => roastMessages.push(m));
                        }
                        if (Array.isArray(parsed.praise)) {
                            praiseMessages.length = 0;
                            parsed.praise.forEach(m => praiseMessages.push(m));
                        }
                        if (Array.isArray(parsed.idle)) {
                            idleMessages.length = 0;
                            parsed.idle.forEach(m => idleMessages.push(m));
                        }
                        return resolve(true);
                    }
                } catch (e) {
                     console.error(`[chaOS] Failed to parse message load output:`, e, stdout);
                }
                return resolve(false);
            }
        );
    });
}

function activate(context) {
    const cfg = getConfig();

    function resetActivity() {
        lastActivityTime = now();
    }

    context.subscriptions.push(
        vscode.workspace.onDidChangeTextDocument(resetActivity),
        vscode.window.onDidChangeTextEditorSelection(resetActivity),
        vscode.window.onDidChangeActiveTextEditor(resetActivity),
        vscode.window.onDidChangeWindowState(resetActivity)
    );

    // --- React to errors ---
    const diagListener = vscode.languages.onDidChangeDiagnostics(async (e) => {
        for (const uri of e.uris) {
            try {
                const diags = vscode.languages.getDiagnostics(uri);
                const errCount = diags.filter(d => d.severity === vscode.DiagnosticSeverity.Error).length;
                const prev = prevErrorCounts.get(uri.toString()) || 0;

                if (errCount > 0 && prev === 0) {
                    const summary = [];
                    const doc = vscode.workspace.textDocuments.find(d => d.uri.toString() === uri.toString());
                    const text = doc ? doc.getText() : null;

                    for (const d of diags) {
                        summary.push({
                            message: d.message,
                            severity: d.severity,
                            code: d.code,
                            range: {
                                start: { line: d.range.start.line, character: d.range.start.character },
                                end: { line: d.range.end.line, character: d.range.end.character }
                            },
                            snippet: (text ? extractSnippet(text, d.range) : null)
                        });
                    }

                    const payload = {
                        file: uri.fsPath || uri.toString(),
                        diagnostics: summary
                    };

                    showRoast(payload);
                } else if (errCount === 0 && prev > 0) {
                    showPraise();
                }

                prevErrorCounts.set(uri.toString(), errCount);
            } catch (ex) { }
        }
    });

    context.subscriptions.push(diagListener);

    // --- Idle detection ---
    idleInterval = setInterval(() => {
        if (now() - lastActivityTime > getConfig().idleTimeoutSec * 1000) {
            showIdle();
            lastActivityTime = now();
        }
    }, 10000);

    context.subscriptions.push({ dispose: () => { if (idleInterval) clearInterval(idleInterval); } });

    // --- Commands ---
    const testCmd = vscode.commands.registerCommand('chaOS.invoke', () => showPraise());
    const refreshCmd = vscode.commands.registerCommand('chaOS.refreshMessages', async () => {
        const ok = await loadMessagesFromPython();
        if (ok) vscode.window.showInformationMessage('chaOS: messages refreshed from Python');
        else vscode.window.showWarningMessage('chaOS: failed to refresh messages from Python. Check Python path and logs.');
    });

    context.subscriptions.push(testCmd, refreshCmd);

    // --- Load startup messages ---
    loadMessagesFromPython().then(ok => {
        if (ok) console.log('chaOS: messages loaded from Python');
        else console.log('chaOS: using built-in fallback messages. Python integration failed.');
    });
}

function deactivate() {
    if (idleInterval) clearInterval(idleInterval);
}

module.exports = { activate, deactivate };
