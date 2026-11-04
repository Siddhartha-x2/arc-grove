"""ARC's Windows assistant: tray icon, global shortcut and hands-free voice,
running as its own process next to the ARC service. Start it yourself with
`python -m arc_agent.assistant`; it never registers itself to run at startup.
The microphone is closed until you start a conversation or turn on "Hey Arc"."""
