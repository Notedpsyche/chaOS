import random, sys, json, os
import google.generativeai as genai
from dotenv import load_dotenv
from pathlib import Path

# --- Configuration and Initialization ---
env_path = Path(__file__).parent / ".env"
load_dotenv(dotenv_path=env_path)

API_KEY = os.getenv("GEMINI_API_KEY")
if not API_KEY:
    # Use sys.stderr for non-JSON output and log missing key
    sys.stderr.write("[chaOS STARTUP] ❌ Error: GEMINI_API_KEY is missing from the .env file.\n")
else:
    sys.stderr.write("[chaOS STARTUP] ✅ API Key loaded successfully.\n")


try:
    # Configure API key even if it's missing, to allow the SDK to throw the official error
    genai.configure(api_key=API_KEY)
except Exception as e:
    # Handle genai configuration failure gracefully
    sys.stderr.write(f"[chaOS STARTUP] ❌ Error configuring Gemini: {e}\n")


# --- Fallback Messages (as provided by user) ---
moods = {
    "roast": [
        "You call that a function? My grandma writes cleaner recursion.",
        "SyntaxError: your life choices.",
        "Even the compiler couldn’t pretend to understand that.",
    ],
    "praise": [
        "That’s clean. Even your linter smiled.",
        "Error-free? Impossible. You’ve transcended humanity.",
        "Beautiful code. Almost makes up for your commit messages.",
    ],
    "idle": [
        "Still thinking? Or just lost in the chaos?",
        "Zen mode: achieved. Bugs await your return.",
        "Procrastination is just debugging reality in slow motion.",
    ],
    "philosophical": [
        "In every bug hides a lesson. In every lesson, more bugs.",
        "The best code compiles within.",
        "To refactor is to rebel against entropy.",
    ]
}

# --- Mood-specific prompts (CRITICAL FIX: Enforcing strict conciseness) ---
prompts = {
    # Demand a one-liner with a maximum word count
    "roast": "You are ChaOS, a relentlessly sarcastic mentor. Provide a single, dark-humored, and concise one-line roast (max 20 words) based on the given error context.",
    # Demand a one-liner with a maximum word count, poetic or not
    "praise": "You are ChaOS, a chaotic philosopher. Provide a single, extremely concise one-line praise (max 20 words) for the programmer's clean code, making it poetic and funny.",
    # Demand a one-liner with a maximum word count
    "idle": "You are ChaOS. Provide a single, brief, and humorous one-line idle message (max 20 words).",
    # Demand a one-liner with a maximum word count
    "philosophical": "You are ChaOS, an AI philosopher. Provide a single, very short, deep reflection on code and chaos (max 20 words).",
}

# --- CRITICAL FIX: Use the available model name ---
GEMINI_MODEL_NAME = "gemini-2.5-flash"


def generate_ai_message(mood, payload=None):
    if not API_KEY:
        # If key is missing, immediately return a simple fallback
        return random.choice(moods[mood])
        
    prompt = prompts.get(mood, prompts["idle"])
    context = ""
    if payload:
        context = f"\n\nError details:\n{json.dumps(payload, indent=2)}"
    
    # CRITICAL ADDITION: Always demand *only* the raw message text
    prompt += "\nProvide ONLY the raw message text. Do not include quotes, markdown, or any introductory phrases."

    try:
        # Use sys.stderr for all debugging/logging output
        sys.stderr.write(f"[chaOS] Generating content for mode: {mood} using model {GEMINI_MODEL_NAME}\n")
        
        # FIX APPLIED HERE: Using the correct model name
        model = genai.GenerativeModel(GEMINI_MODEL_NAME)
        response = model.generate_content(prompt + context)
        return response.text.strip()
        
    except Exception as e:
        # FIX: Use sys.stderr for error logging to avoid corrupting stdout JSON
        sys.stderr.write(f"[chaOS] ⚠️ Gemini generation failed: {e}\n")
        # In case of API failure (like invalid key), we must fall back
        return random.choice(moods[mood])


def chaos_response(event, payload=None):
    mood = event if event in moods else "roast"
    msg = generate_ai_message(mood, payload)
    
    # Always print the final message as valid JSON to stdout
    return json.dumps({"mood": mood, "message": msg})


if __name__ == "__main__":
    arg = sys.argv[1] if len(sys.argv) > 1 else "roast"

    # CRITICAL FIX: Wrap the entire execution block to catch stray exceptions
    try:
        # Handler for loading messages (called by loadMessagesFromPython in extension.js)
        if arg == "messages":
            # Node expects a JSON object containing the lists of messages
            print(json.dumps({
                "roast": moods["roast"],
                "praise": moods["praise"],
                "idle": moods["idle"]
            }))
            sys.exit(0)


        # If mode == diagnostics, read errors from stdin (called by showRoast)
        if arg == "diagnostics":
            try:
                payload = sys.stdin.read()
                data = json.loads(payload) if payload else {}
                diags = data.get("diagnostics", [])
                
                if diags:
                    # Extracting specific details for the AI prompt context
                    first = diags[0]
                    err_msg = first.get("message", "")
                    err_line = first.get("range", {}).get("start", {}).get("line", "?")
                    err_snippet = first.get("snippet", "No code snippet provided.")
                    
                    payload_data = {
                        "error_message": err_msg,
                        "line_number": err_line,
                        "code_snippet": err_snippet,
                        "diagnostic_count": len(diags)
                    }
                    
                    print(chaos_response("roast", payload_data))
                else:
                    # Should not happen often, but fallback to general roast
                    print(chaos_response("roast"))
            except Exception as e:
                # Catch error during diagnostics reading/parsing
                sys.stderr.write(f"[chaOS] Error processing diagnostics payload: {e}\n")
                print(chaos_response("roast")) # Fallback
                
        # Default handler for praise/idle (called by showPraise/showIdle)
        else:
            print(chaos_response(arg))
            
    except Exception as final_e:
        # This catch-all ensures we print *something* if the script is failing outside
        # of the generate_ai_message try block, and exit cleanly.
        sys.stderr.write(f"[chaOS] 🚨 Critical failure in main block: {final_e}\n")
        print(chaos_response("roast")) # Always output JSON as a last resort

    # CRITICAL: Always explicitly exit with success status (0) to prevent Node.js execFile error
    sys.exit(0)
