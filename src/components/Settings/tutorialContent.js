// Content for the in-app Tutorial (Settings › Guide). Plain data so it is easy to keep in
// step with the UI: each chapter is a page or area of the app, each group a part of that
// page, and each item one button / control and what it does.
//
// `primary` is the platform's primary shortcut modifier (Ctrl on Mac, Alt elsewhere).

export function buildTutorialChapters({ primary = "Ctrl" } = {}) {
  const P = primary;
  return [
    {
      id: "start",
      title: "Getting Started",
      intro:
        "Peel The Stickers is a speedcubing timer with stats, a profile and a social side. You can time solves without an account; signing in saves everything to the cloud so it follows you between devices.",
      steps: [
        "Press Sign in (top left of the home page) to create an account or log in.",
        "Pick your main event by clicking the puzzle picture next to the scramble.",
        "Hold the spacebar (or hold your finger on the screen), let go to start, press any time to stop.",
        "Click any time in the list to see its details, add a penalty or delete it.",
        "Open Stats from the top bar to see charts of everything you've done.",
      ],
      groups: [
        {
          title: "Account",
          items: [
            { name: "Sign in", desc: "Shown top left on the home page while signed out. Opens the sign-in window where you can log in or create an account." },
            { name: "Email (private)", desc: "Optional when signing up. Only used for password resets; it is never shown to anyone. You can add or change it later in Settings › Account." },
            { name: "Forgot password", desc: "From the sign-in window. Sends a reset link to your account email; the link opens a page to choose a new password (10+ characters)." },
            { name: "Welcome setup", desc: "The first time you sign in you're asked for a username, profile colour, main event and an optional profile scramble. All of these can be changed in Settings › Profile." },
          ],
        },
        {
          title: "Banners and notices",
          items: [
            { name: "Add-email banner", desc: "Reminds you to add a recovery email. Press × to hide it." },
            { name: "Import banner", desc: "Shows progress while a large import runs in the background. You can keep timing while it runs." },
            { name: "Offline banner", desc: "Appears when the connection drops. Solves keep being recorded on this device; when you're back online you're asked which event and session to add them to." },
          ],
        },
      ],
    },
    {
      id: "nav",
      title: "Navigation",
      intro:
        "The navigation bar is always at the top of the page. On a phone it shows as a row of icons, or as a single menu button if you choose that in Settings › Appearance › Phone Navigation.",
      groups: [
        {
          title: "Top bar",
          items: [
            { name: "Timer (logo)", desc: "Back to the home page and timer.", keys: `${P}+H` },
            { name: "Profile", desc: "Your profile page: picture, stats cards, posts and followers.", keys: `${P}+U` },
            { name: "Stats", desc: "The full stats page with charts, tables and filters.", keys: `${P}+Y` },
            { name: "Social", desc: "Activity feed, messages, groups and shared averages.", keys: `${P}+G` },
            { name: "Settings (gear)", desc: "Opens this Settings window." },
            { name: "Menu button", desc: "Phone only, when Phone Navigation is set to Menu button. Opens a drawer with the same links and their names." },
          ],
        },
      ],
    },
    {
      id: "home",
      title: "Home: The Timer",
      intro:
        "The home page is where you solve. From top to bottom: the scramble, the puzzle preview with your event, the tag dock, the timer, then your time list and averages.",
      groups: [
        {
          title: "Scramble bar",
          items: [
            { name: "Scramble text", desc: "Click it to copy the scramble to your clipboard. A short message confirms the copy." },
            { name: "‹ Previous scramble", desc: "Go back to an earlier scramble.", keys: "Option+Left" },
            { name: "› Next scramble", desc: "Skip to a new scramble without solving.", keys: "Option+Right" },
            { name: "+ Add Solve", desc: "Type in a time by hand (for solves done on another timer). Can be hidden in Settings › Timer › Show Add Solve Button." },
            { name: "Off-scramble hint", desc: "With a smart cube connected, if you turn the wrong move while scrambling the bar shows the moves needed to get back on track." },
            { name: "Relay leg buttons", desc: "Relay events only. Shows each leg (e.g. 2x2 / 3x3 / 4x4); click one to jump to that leg's scramble." },
          ],
        },
        {
          title: "Puzzle preview and event",
          items: [
            { name: "Puzzle picture", desc: "Shows the scrambled state. Click it (or the event name) to open the event selector." },
            { name: "Event selector", desc: "Pick an event and session. Every event has a Main session; + Add Session makes more (e.g. \"Comp practice\"). Rename Session / Rename Event and Delete Session / Delete Event are in each session's menu. + Add Custom Event makes your own event; Create Custom Relay Event builds a relay from any legs (repeats allowed). The Imports group holds sessions brought in from other timers." },
            { name: "Event shortcuts", desc: `Jump straight to an event: ${P}+2 … ${P}+7 for 2x2–7x7, ${P}+O OH, ${P}+B BLD, ${P}+Q Square-1, ${P}+K Skewb, ${P}+C Clock, ${P}+M Megaminx, ${P}+P Pyraminx, ${P}+F FTO.` },
            { name: "Practice", desc: "Starts practice mode: solves aren't saved while it's on. Press it again to end practice; you'll be asked whether to save the practice solves and to which session." },
            { name: "Go Live", desc: "Broadcast your scrambles so friends can join and solve the same ones in real time. While live the pill shows you're hosting; press Stop to end." },
          ],
        },
        {
          title: "The timer",
          items: [
            { name: "Keyboard", desc: "Hold the spacebar, release to start, press space again to stop. Esc cancels before the solve starts." },
            { name: "Touch", desc: "On a phone or tablet, hold a finger on the screen for a moment, lift to start, tap to stop." },
            { name: "Inspection", desc: "With WCA Inspection on, the first press starts 15 seconds of inspection (counting down or up, with optional beeps). Going past 15 seconds adds a +2, as in the WCA rules. Fullscreen Inspection hides everything else while you inspect." },
            { name: "Type", desc: "Timer Input = Type shows a keypad. Tap or type the digits and press Enter to add the time." },
            { name: "Connect Stackmat", desc: "Timer Input = Stackmat. Reads a wired Stackmat (or any timer with a Stackmat data port) through your microphone or line-in jack: plug it in, press Connect Stackmat and allow the microphone. The dot turns green once the timer is heard. If it isn't, pick the right audio input in Settings › Timer." },
            { name: "Connect GAN Timer", desc: "Timer Input = GAN Timer. Pairs a GAN smart timer over Bluetooth; Disconnect unpairs it." },
            { name: "Connect QiYi Timer", desc: "Timer Input = QiYi Timer. Pairs a QiYi Smart Timer, or a wired timer with QiYi's Bluetooth adapter, over Bluetooth." },
            { name: "Connect (smart cube)", desc: "Timer Input = Smart Cube. Pairs a GAN, MoYu or QiYi smart cube. The timer can start on your first turn and stop when the cube is solved (Cube Auto Start / Auto Stop). Reconnect appears if the link drops." },
            { name: "Reset cube to solved", desc: "If the on-screen cube gets out of sync with the real one, solve the real cube by hand then press this." },
            { name: "3D cube", desc: "Live 3D view of a connected smart cube (Settings › Timer › Show 3D Cube). The align button lines the view up: hold the cube white-up, green-front and press it." },
            { name: "Step bar", desc: "Under the time after a smart-cube solve: how long each step (cross, F2L pairs, OLL, PLL…) took. Turn on with Show Step Bar Under Time." },
          ],
        },
        {
          title: "Tag dock",
          items: [
            { name: "Cube", desc: "Choose which cube you're using; it's saved on every new solve. Models come from your Cube Collection (Settings › Tags)." },
            { name: "Color", desc: "The colour you start on (cross colour)." },
            { name: "Algorithms", desc: "Tag the OLL / PLL / CLL / CMLL you got, so Stats can break times down by case." },
            { name: "Tag / Add Tag", desc: "Your own tags: type a name and value (e.g. Lighting: Bad). Apply sets it; Show On Home / Hide On Home controls whether it stays in the dock." },
            { name: "Show / Hide tags", desc: "Collapse the tag dock to keep the home page clean." },
          ],
        },
        {
          title: "Times and averages",
          items: [
            { name: "Time list", desc: "Your solves with AO5 and AO12 beside each. Click a time to open its detail view. Rolling (newest first) by default; Settings › Layout can make it a fixed grid, scroll sideways, or sit beside the timer." },
            { name: "Select several", desc: "Shift-, Ctrl- or Cmd-click times to select more than one; a bulk action bar appears (see Solve Detail & Bulk Actions)." },
            { name: "Older / Newer", desc: "Page through earlier solves in the non-rolling list." },
            { name: "Averages table", desc: "Current and Best for each average (Ao5, Ao12, Ao25…). Strict shows non-overlapping averages; BPA/WPA show the best and worst possible average of the Ao5 you're in the middle of. Off by default on phones; Settings › Averages turns it on." },
            { name: "Home stat overlays", desc: "Optional floating charts beside or behind the averages. Turn them on and style them in Settings › Overlays." },
          ],
        },
        {
          title: "Player bar",
          items: [
            { name: "Player bar", desc: "Strip at the bottom with your session, solve count, mode and active tags.", keys: `${P}+J` },
            { name: "Hide player bar", desc: "Tucks it away; the shortcut brings it back." },
            { name: "Practice / Live badge", desc: "Shows when practice mode is on, or when you're hosting or following a live room. Stop / Leave ends it." },
            { name: "Refresh / Exit", desc: "Shown during a shared average: pull the latest solves from the others, or leave the shared run." },
          ],
        },
      ],
    },
    {
      id: "detail",
      title: "Solve Detail & Bulk Actions",
      intro:
        "Clicking a time opens its detail window. Selecting several times opens the bulk action bar instead.",
      groups: [
        {
          title: "Solve detail",
          items: [
            { name: "+2", desc: "Add a 2-second penalty. Press again to remove it.", keys: "Ctrl+Shift+2 (last solve)" },
            { name: "DNF", desc: "Mark the solve as Did Not Finish. Press again to remove.", keys: "Ctrl+Shift+3 (last solve)" },
            { name: "Clear penalty", desc: "Shortcut only: removes +2 / DNF from the last solve.", keys: "Ctrl+Shift+1" },
            { name: "Move", desc: "Move the solve to another event or session. Undo puts it back." },
            { name: "Share", desc: "Post the solve to your Social home feed, send it in a conversation, or post it to one of your groups, with a caption." },
            { name: "Add to Profile", desc: "Save the solve to one of your profile lists (e.g. PBs) or make a new list." },
            { name: "Delete", desc: "Delete the solve.", keys: "Ctrl+Shift+4 (last solve) · undo Ctrl+Shift+Z" },
            { name: "Note", desc: "Add a note to remember anything about the solve." },
            { name: "Tags", desc: "See and edit the solve's tags: type a tag name and value to add one, × to remove." },
            { name: "Previous / Next", desc: "Step through neighbouring solves without closing the window." },
            { name: "Reconstruction", desc: "Smart-cube solves only: every move, split into steps, with time per step, TPS and recognition pauses, compared to your averages." },
            { name: "Average detail", desc: "Click an average (Ao5, Ao12…) to see every solve in it, the trimmed ones and the tags used." },
          ],
        },
        {
          title: "Bulk action bar",
          items: [
            { name: "Tags", desc: "Set tags on every selected solve. Merge adds to existing tags; Replace overwrites them." },
            { name: "Move", desc: "Move the selected solves to another event and session." },
            { name: "Share / Post note", desc: "Share the selection as a post, with an optional note." },
            { name: "Delete", desc: "Delete all selected solves. Undo appears right after." },
            { name: "Clear", desc: "Deselect everything." },
          ],
        },
      ],
    },
    {
      id: "stats",
      title: "Stats",
      intro:
        "The Stats page shows everything about your solving. The scope bar at the top decides which solves are counted; every card and chart below follows it.",
      steps: [
        "Click Event in the scope bar and pick an event (or several).",
        "Click Range and choose Last 100 solves, or switch View by to Time and pick dates.",
        "Click any card to open it full-size.",
        "Press + to add a second stat group and compare two scopes side by side.",
      ],
      groups: [
        {
          title: "Scope bar",
          items: [
            { name: "Event / Events", desc: "Which events to include. All events selects everything; Invert flips the selection; Only next to an event picks just that one." },
            { name: "Sessions", desc: "Main only, All sessions, or any mix of sessions." },
            { name: "Tags", desc: "Filter by tag: cube model, start colour, method and algorithms, solve source (e.g. WCA) or time input. The pencil edits filters, + adds one." },
            { name: "Range", desc: "How many solves: preset Last N buttons, or type a number and Apply. Combined counts your last N across all chosen events; Per event takes the last N of each." },
            { name: "View by", desc: "Solves counts back by solves. Time (Everything with several events) uses a window of days instead." },
            { name: "Date range", desc: "Today, Last 7, Last 30, This Month, This Year, All Time, or pick dates on the calendar. Click a month name to select the whole month; Shift-click to add it to the range." },
            { name: "Color", desc: "The colour palette used for the charts." },
            { name: "Day − / Today / Day +", desc: "Step the day window back or forward, or jump to today. Week, Month and All widen the window." },
            { name: "× Close", desc: "Close the scope panel (Esc also works)." },
          ],
        },
        {
          title: "Comparing",
          items: [
            { name: "+ Add stat group", desc: "Adds a second scope row (B). Every chart then shows A and B together." },
            { name: "Remove stat group", desc: "Removes group B, or removes A and promotes B." },
            { name: "Link / Unlink", desc: "When linked, changing a control on one row changes it on the other too." },
          ],
        },
        {
          title: "Cards and charts",
          items: [
            { name: "Overview / Summary", desc: "Best, worst, mean, median, σ, +2 and DNF counts, and Single / Ao5 / Ao12 / Ao100… Current and best. Day views add busiest hour, fastest hour and a daily trend." },
            { name: "All events matrix", desc: "Your best single, Ao5 and Ao12 for every event at once." },
            { name: "Line chart", desc: "Every solve plus rolling averages over time. Zoom in/out, page to older or newer solves, show one more / one fewer solve, toggle Dots, change the Scale and set min/max seconds." },
            { name: "Penalty / Event Breakdown", desc: "Pie or percent bar of OK vs +2 vs DNF, or how your solves split across events." },
            { name: "Solves Distribution", desc: "Bar chart of how many solves fall in each time band." },
            { name: "Tag breakdown", desc: "Compare tags (cubes, colours, algs…) by Avg, Best, Worst or Count. The colour toggle switches between tag colours and a green-to-red ranking." },
            { name: "When you solve", desc: "Solves through the day by hour. Colour by Event, Speed, Cube, Start colour or Input; stack, or sort fastest / slowest first." },
            { name: "Step splits", desc: "Smart-cube solves: time, moves and TPS per step, with recognition vs execution." },
            { name: "Calendar / buckets", desc: "Days shaded by solve count, best, Mo3, Ao5 or Ao12. Hover a day for its numbers; WCA competition days show a WCA badge with the competition name." },
            { name: "Time table", desc: "Every solve in the scope with Ao5/Ao12. The strict view splits solves into non-overlapping groups (1–5, 6–10…) and counts sub-X solves." },
            { name: "Expand a card", desc: "Click a card to open it full-size. From there, Share posts it to Social (optionally letting viewers use the chart controls) and Save to Profile adds it to your profile. Esc closes it." },
            { name: "Competition banner", desc: "When the date range lands on a WCA competition day, a banner shows the competition; click it to open the competition page." },
          ],
        },
        {
          title: "Importing and exporting",
          items: [
            { name: "Import Solves", desc: "In Settings › Stats (opened from the Stats page). Choose or paste a csTimer export (everything, or one session as CSV), a PTS export, a CSV or a list of times. Each session in it gets a row: untick what you don't want, pick its puzzle and session, and add tags if you like. The solves are added in the background, so you can keep timing or close the page." },
            { name: "Export Data", desc: "Download your whole account, or just chosen events or sessions." },
          ],
        },
      ],
    },
    {
      id: "profile",
      title: "Profile",
      intro:
        "Your profile is your public page. Other people's profiles look the same, with a Follow button instead of the edit controls.",
      groups: [
        {
          title: "Header",
          items: [
            { name: "Name, colour, WCA ID", desc: "Set in Settings › Profile. Your profile colour tints your charts and shared averages." },
            { name: "Total Solves / Most Solves / Most Time", desc: "Quick numbers about your solving, with the event you've done the most of." },
            { name: "Customize stats", desc: "Choose which stat cards appear on your profile." },
            { name: "View Full Stats", desc: "Open the Stats page (on someone else's profile, only if they've shared their full stats with you)." },
            { name: "Followers / Following", desc: "Opens the list. Accept or Decline follow requests, Follow back, Remove follower, Unfollow, and Share stats to let someone see your full stats page." },
            { name: "Groups", desc: "How many groups you're in. Opens the list; click one to go to its page." },
            { name: "Follow / Follow Back / Requested / Following", desc: "On someone else's profile. Click Following to unfollow. Private accounts show Requested until they accept." },
          ],
        },
        {
          title: "Tabs",
          items: [
            { name: "Stats", desc: "Your stat cards. Add a card and pick its type (Line Chart, Stats Summary, Distribution, Event Breakdown, Bar Chart, Time Table), event and session. Move earlier / Move later reorders; × removes." },
            { name: "Event bests list", desc: "Your best times per event, shown Vertical or Horizontal." },
            { name: "Posts", desc: "Everything you've shared. Open a post to read and add comments, or Delete Post." },
            { name: "Saved", desc: "Your saved solve lists. + New list makes one; Edit list renames, hides (Hidden = only you can see it) or deletes it. Show tags shows each solve's tags on its tile." },
          ],
        },
      ],
    },
    {
      id: "social",
      title: "Social",
      intro:
        "Social has two tabs: the Activity feed and Messages. Shared averages, group chats and stream rooms all live in Messages. Search opens people and groups.",
      groups: [
        {
          title: "Tabs and tools",
          items: [
            { name: "Activity", desc: "Posts and solves from people you follow." },
            { name: "Messages", desc: "Your conversations: direct messages, groups and rooms." },
            { name: "Search", desc: "Find people by username, name or WCA ID, browse public groups, and open or start your own. Who can find you is up to your Privacy settings." },
            { name: "New group chat", desc: "Start a Group chat (a chat with several friends) or a Stream Room (a room that follows the host's scrambles), with an optional room code." },
            { name: "Join room", desc: "Enter a room code to join a stream room." },
          ],
        },
        {
          title: "Groups",
          items: [
            { name: "Public or private", desc: "Public groups show in search and anyone can read and join them. Private groups never show anywhere; people join with an invite link from an admin." },
            { name: "Posts", desc: "Write to the group, or use Share on a solve or chart and pick the group." },
            { name: "Competitions", desc: "Everyone solves the same scrambles, one at a time and one try each, before it closes. The solves also count in your own stats." },
            { name: "Members", desc: "The owner can make admins or hand over the group. Admins can remove people, edit the group and reset its invite link." },
          ],
        },
        {
          title: "In a conversation",
          items: [
            { name: "Send", desc: "Send a message (Enter sends, Shift+Enter makes a new line). Scroll up to load older messages." },
            { name: "Members", desc: "Groups: see everyone in the group." },
            { name: "Shared solve stats", desc: "Sessions played together, shared solves and your wins." },
            { name: "Shared Average / New Shared Avg", desc: "Start a shared session with the people in this chat (see below)." },
            { name: "Start Hosting / Host Another", desc: "Stream rooms: broadcast your scrambles to everyone in the room." },
          ],
        },
        {
          title: "Starting a shared session",
          items: [
            { name: "Average", desc: "Everyone does the same N scrambles; lowest mean wins. Choose Average of, Best of, or Sets." },
            { name: "Head to Head", desc: "1-on-1 only. First to X sets, first to Y solves per set." },
            { name: "Tournament", desc: "Groups: Knockout (lose a match and you're out) or Round robin (everyone vs everyone). Seed by Random draw, By PB or Set order." },
            { name: "Host Live", desc: "Run the session live for the group, everyone solving at once." },
            { name: "+ Event", desc: "Give players different events: Everyone the same, Different per player or Different per side." },
            { name: "Start Shared Session", desc: "Sends the invite. The others join from the message card." },
          ],
        },
        {
          title: "Shared average card",
          items: [
            { name: "Start Session / Join Live", desc: "Load the shared scrambles into your timer. Your home page switches to the shared view." },
            { name: "Table / Time Items", desc: "See results as a table or as solve-by-solve time tiles. Fastest sorts the players." },
            { name: "Standings", desc: "Tournaments: ranks, rounds, matchups and the champion." },
            { name: "Go To Next", desc: "Move to the next match or round." },
            { name: "Refresh / Exit / Dismiss", desc: "Pull the latest times, leave the session, or hide the card." },
          ],
        },
      ],
    },
    {
      id: "competitions",
      title: "Competitions & Live Rooms",
      intro:
        "WCA results imported from your WCA ID appear as competitions, and live rooms let friends solve the same scrambles at the same time.",
      groups: [
        {
          title: "Competitions",
          items: [
            { name: "WCA Import", desc: "Settings › WCA: enter your WCA ID and sync. Your official solves are added with Solve Source = WCA, grouped by competition." },
            { name: "Competition page", desc: "Open a competition from the WCA banner on the Stats page to see your results there, event by event. You need to be signed in." },
          ],
        },
        {
          title: "Live rooms",
          items: [
            { name: "Go Live (host)", desc: "From the home page. Anyone who joins gets your scrambles as you go." },
            { name: "Following a room", desc: "The live bar shows the host and others in the room. Jump to current catches you up; Leave exits." },
            { name: "Host switched events", desc: "If the host changes event you're asked whether to switch with them." },
          ],
        },
      ],
    },
    {
      id: "settings",
      title: "Settings",
      intro:
        "Settings is one long scrolling page; the buttons at the top jump to each section. Most changes save instantly. Profile and tag changes need Save All (you'll be asked if you close with unsaved changes).",
      groups: [
        {
          title: "Sections",
          items: [
            { name: "Appearance", desc: "Primary and secondary colours, timer size and font, navigation arrow style, home puzzle view, phone navigation, Megaminx view, stats colours and puzzle icons, what Stats opens with, detail view surface, time colour modes and cube colours." },
            { name: "Timer", desc: "Timer input (Keyboard, Type, Stackmat, GAN Timer, QiYi Timer, Smart Cube), smart-cube auto start/stop, 3D cube and step bar, on-screen keypad, Add Solve button, relay timing, scramble type (Random State or Legacy) and WCA inspection options." },
            { name: "Layout", desc: "Time list style (rolling or fixed grid, columns, rows, sideways scrolling) and what sits beside the timer." },
            { name: "Averages", desc: "Show the averages table on small screens, show strict averages, how many solves are trimmed from each average, and whether means tolerate DNFs." },
            { name: "Overlays", desc: "Up to three floating charts on the home page (left, right, background): chart type, colours, size, opacity and how many recent solves to include." },
            { name: "Keys", desc: "Change every keyboard shortcut, the primary modifier, and quick-tag keys for the last solve." },
            { name: "Account", desc: "Your private account email and password." },
            { name: "Profile", desc: "Username, colour, profile event and scramble, chosen stats, date founded, cube collection and WCA ID." },
            { name: "Privacy", desc: "Who can find you in search, message you, comment, and see each part of your profile (Everyone, Followers, Friends or Only me), quick Show / Hide everything, and Private account (new followers need approval)." },
            { name: "WCA", desc: "Sync your official results and see when they were last synced." },
            { name: "Tags", desc: "Your cube collection and which tags show up for each event." },
            { name: "Stats", desc: "Recompute stats if numbers look off (by session, event or tag), plus Import and Export when opened from the Stats page." },
          ],
        },
        {
          title: "Footer",
          items: [
            { name: "Save All", desc: "Saves profile and tag changes." },
            { name: "Sign Out", desc: "Signs you out on this device." },
            { name: "Terms · Privacy · Contact / delete account", desc: "Legal pages, and an email link to contact us or delete your account." },
          ],
        },
      ],
    },
    {
      id: "keys",
      title: "Keyboard Shortcuts",
      intro: `Default shortcuts. "${P}" is your primary modifier; change it and any shortcut in Settings › Keys.`,
      groups: [
        {
          title: "Timer",
          items: [
            { name: "Start / stop", desc: "Hold, release to start, press to stop.", keys: "Space" },
            { name: "Cancel", desc: "Cancel a solve that hasn't started (or inspection).", keys: "Esc" },
            { name: "Previous / next scramble", keys: "Option+Left / Option+Right" },
            { name: "Toggle player bar", keys: `${P}+J` },
          ],
        },
        {
          title: "Last solve",
          items: [
            { name: "Clear penalty", keys: "Ctrl+Shift+1" },
            { name: "+2", keys: "Ctrl+Shift+2" },
            { name: "DNF", keys: "Ctrl+Shift+3" },
            { name: "Delete", keys: "Ctrl+Shift+4" },
            { name: "Undo delete", keys: "Ctrl+Shift+Z" },
          ],
        },
        {
          title: "Pages",
          items: [
            { name: "Home", keys: `${P}+H` },
            { name: "Profile", keys: `${P}+U` },
            { name: "Stats", keys: `${P}+Y` },
            { name: "Social", keys: `${P}+G` },
          ],
        },
        {
          title: "Events",
          items: [
            { name: "2x2 – 7x7", keys: `${P}+2 … ${P}+7` },
            { name: "3x3 OH", keys: `${P}+O` },
            { name: "3x3 BLD", keys: `${P}+B` },
            { name: "Square-1", keys: `${P}+Q` },
            { name: "Skewb", keys: `${P}+K` },
            { name: "Clock", keys: `${P}+C` },
            { name: "Megaminx", keys: `${P}+M` },
            { name: "Pyraminx", keys: `${P}+P` },
            { name: "FTO", keys: `${P}+F` },
          ],
        },
      ],
    },
  ];
}
