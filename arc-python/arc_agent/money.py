"""A local spending log: "I spent 250 on lunch", "how much did I spend this week?", a monthly budget.

Amounts, dates and categories are read from the user's own words by code here, never taken from model output.
Every change (logging, removing, budget) is proposed, confirmed and undoable by the agent. It's only a record:
nothing here moves money or connects to a bank. Everything lives in money.json in ARC's data folder.
"""

from __future__ import annotations

import json
import re
import threading
import time
import uuid
from calendar import monthrange
from datetime import date, timedelta
from pathlib import Path
from typing import Any

MAX_AMOUNT = 10_000_000
MAX_ENTRIES = 5000
CURRENCY = "₹"

CATEGORIES: dict[str, tuple[str, ...]] = {
    "groceries": ("grocery", "groceries", "vegetables", "veggies", "fruits", "milk", "bigbasket", "blinkit", "zepto", "instamart", "supermarket", "dmart"),
    "food": ("lunch", "dinner", "breakfast", "food", "snack", "snacks", "coffee", "tea", "chai", "swiggy", "zomato", "restaurant", "pizza", "biryani",
             "canteen", "mess", "burger", "dominos", "juice", "ice cream", "cafe", "meal", "drinks"),
    "transport": ("auto", "uber", "ola", "rapido", "bus", "metro", "train", "petrol", "fuel", "diesel", "cab", "taxi", "parking", "flight", "toll", "bike service"),
    "bills": ("rent", "electricity", "wifi", "wi-fi", "internet", "recharge", "phone bill", "bill", "gas", "water bill", "emi", "subscription"),
    "shopping": ("amazon", "flipkart", "myntra", "clothes", "shirt", "shoes", "jeans", "headphones", "earphones", "gadget", "shopping", "ajio", "meesho"),
    "entertainment": ("movie", "movies", "netflix", "spotify", "prime", "hotstar", "game", "games", "concert", "outing", "party", "bowling"),
    "education": ("book", "books", "course", "fees", "fee", "exam", "stationery", "printout", "printouts", "xerox", "notebook", "pen", "udemy", "tuition"),
    "health": ("medicine", "medicines", "doctor", "pharmacy", "hospital", "gym", "clinic", "tablets", "checkup"),
}
LABELS = {"groceries": "Groceries", "food": "Food", "transport": "Transport", "bills": "Bills", "shopping": "Shopping",
          "entertainment": "Entertainment", "education": "Education", "health": "Health", "other": "Other"}

_NUM = r"(\d{1,3}(?:,\d{2,3})+|\d+)(?:\.(\d{1,2}))?"
_CUR_BEFORE = re.compile(r"(?:₹|\brs\.?|\binr|\$)\s*" + _NUM + r"(\s*k\b)?", re.I)
_CUR_AFTER = re.compile(r"\b" + _NUM + r"(\s*k\b)?\s*(?:₹|rs\b\.?|rupees?\b|bucks\b|inr\b)", re.I)
_AFTER_VERB = re.compile(r"\b(?:spent|spend|paid|pay|cost|costs|costed|was|for|gave|bought\s+\S+(?:\s+\S+)?\s+for)\s+(?:about\s+|around\s+|like\s+)?" + _NUM + r"(\s*k\b)?", re.I)
_ANY_NUM = re.compile(r"(?<![\w:/-])" + _NUM + r"(\s*k\b)?(?![\w:/-])", re.I)
_LEAD = re.compile(r"^(please\s+)?(log|add|note|record|track|save)?\s*(an?\s+)?(expense|spend(ing)?)?\s*(of\s+|:)?\s*|"
                   r"^(i\s+)?(just\s+)?(spent|paid|bought|gave|got)\s+", re.I)
_DAY = re.compile(r"\b(yesterday|today|this morning|tonight|last night)\b", re.I)
SUMMARY_WORDS = re.compile(r"\b(how much (did|have|do) i (spend|spent|pay|paid)|my (spending|expenses)|spent (this|last|so far|today|yesterday)|"
                           r"spending (this|last|so far)|where('?s| is| did) my money|expenses?\b)", re.I)


def _amount(m: re.Match[str]) -> float:
    v = float(m[1].replace(",", "") + ("." + m[2] if m[2] else ""))
    return v * 1000 if m[3] and m[3].strip().lower() == "k" else v


def parse_amount(text: str) -> float | None:
    """The amount the user named: next to a currency sign, right after 'spent/paid/for', or the only number.
    Vague amounts ("3 or 4 hundred", "200-300", "a few thousand") return None so ARC asks instead of guessing."""
    if re.search(r"\d\s*(or|to|-|–)\s*\d|\b(hundred|thousand|lakhs?|crores?|few|couple)\b", text, re.I):
        return None
    # "spent 2 hours reading", "paid for 3 people": durations and counts are never amounts
    text = re.sub(r"\b\d+(\.\d+)?\s*(hours?|hrs?|minutes?|mins?|days?|weeks?|months?|years?|km|kms|kg|times|pages|people|persons|friends)\b",
                  " ", text, flags=re.I)
    for rx in (_CUR_BEFORE, _CUR_AFTER, _AFTER_VERB):
        found = list(rx.finditer(text))
        if found:
            v = _amount(found[0])
            return v if 0 < v <= MAX_AMOUNT else None
    nums = list(_ANY_NUM.finditer(text))
    if len(nums) == 1:
        v = _amount(nums[0])
        return v if 0 < v <= MAX_AMOUNT else None
    return None


def items(text: str) -> list[tuple[float, str, str]] | None:
    """Every expense in "spent 250 on lunch and 80 on an auto": [(amount, note, category)], or None when an amount
    is missing or vague. Pieces without an amount ("netflix and spotify") stay with the amount before them."""
    if parse_amount(text) is None:
        return None
    pieces: list[str] = []
    for part in re.split(r"\s*,(?!\d)\s*(?:and\s+)?|\s+(?:and|plus)\s+|\s*;\s*", text.strip()):  # "2,499" stays whole
        if not part:
            continue
        if pieces and not _ANY_NUM.search(part) and not _CUR_BEFORE.search(part):
            if re.search(r"\b(spent|paid|pay|bought|gave)\b", part, re.I):
                return None  # "...and paid for an auto": a second spend with no amount, so ask
            pieces[-1] += " and " + part
        else:
            pieces.append(part)
    if len(pieces) > 12:
        return None
    out = []
    lead = re.match(r"^(.*?\b(?:spent|paid))\b", pieces[0], re.I)
    for i, piece in enumerate(pieces):
        v = parse_amount(piece)
        if v is None:
            return None
        ctx = piece if i == 0 or not lead else lead[1] + " " + piece
        out.append((v, note_of(ctx), category_of(piece)))
    return out


def grounded(step_text: str, request: str) -> bool:
    """A planned step's amount must be one the user actually said in their request (the planner can't invent one)."""
    v = parse_amount(step_text)
    if v is None:
        return True  # nothing to log yet; the tool will ask "how much?"
    said = {_amount(m) for rx in (_CUR_BEFORE, _CUR_AFTER, _ANY_NUM) for m in rx.finditer(request)}
    return v in said


def category_of(text: str) -> str:
    low = " " + re.sub(r"[^\w\s-]", " ", text.lower()) + " "
    for cat, words in CATEGORIES.items():
        if any(f" {w} " in low or (len(w) > 4 and f" {w}" in low) for w in words):
            return cat
    return "other"


def note_of(text: str) -> str:
    """What it was for: 'on lunch', 'for an auto', 'at Dominos'; else the words around the amount."""
    t = _DAY.sub(" ", text)
    m = re.search(r"\b(?:on|for|at|towards)\s+(?!about\b|around\b|\d)(.+)$", t, re.I)
    words = m[1] if m else t
    words = re.sub(r"\s+(for|with)\s+(\d+|two|three|four|five)\s+(people|persons?|of us|friends)\b.*$", "", words, flags=re.I)
    for rx in (_CUR_BEFORE, _CUR_AFTER, _ANY_NUM):
        words = rx.sub(" ", words)
    words = _LEAD.sub("", words.strip())
    words = re.sub(r"\b(i|just|spent|paid|rupees?|rs|inr|bucks)\b", " ", words, flags=re.I)
    words = re.sub(r"^\s*(on|for|at)\b", " ", words, flags=re.I)
    words = re.sub(r"\s+", " ", words).strip(" .,!?:;-")
    return words[:80] or "expense"


def money(v: float, cur: str = CURRENCY) -> str:
    """₹1,23,456 grouping for rupees; 1,234 for others; two decimals only when needed."""
    whole, frac = int(v), round(v - int(v), 2)
    s = str(whole)
    if cur == "₹" and len(s) > 3:
        head, tail = s[:-3], s[-3:]
        head = ",".join([head[max(0, i - 2):i] for i in range(len(head), 0, -2)][::-1])
        s = head + "," + tail
    elif len(s) > 3:
        s = f"{whole:,}"
    if frac:
        s += f"{frac:.2f}"[1:]
    return cur + s


def period_of(text: str, today: str) -> tuple[str, str, str]:
    """(label, first day, last day) the user asked about; this month by default."""
    d = date.fromisoformat(today)
    low = text.lower()
    if "yesterday" in low:
        y = (d - timedelta(days=1)).isoformat()
        return "Yesterday", y, y
    if "today" in low:
        return "Today", today, today
    if "last week" in low:
        start = d - timedelta(days=d.weekday() + 7)
        return "Last week", start.isoformat(), (start + timedelta(days=6)).isoformat()
    if re.search(r"\b(this week|past week|7 days|seven days|week)\b", low):
        return "This week", (d - timedelta(days=d.weekday())).isoformat(), today
    if "last month" in low:
        last = d.replace(day=1) - timedelta(days=1)
        return "Last month", last.replace(day=1).isoformat(), last.isoformat()
    if re.search(r"\b(this year|year)\b", low):
        return "This year", d.replace(month=1, day=1).isoformat(), today
    return "This month", d.replace(day=1).isoformat(), today


def category_filter(text: str) -> str | None:
    low = text.lower()
    for cat, label in LABELS.items():
        if cat != "other" and re.search(rf"\bon\s+{cat}\b|\b{cat}\b", low):
            return cat
    c = category_of(re.sub(r"\b(how much|did|i|spend|spent|this|last|week|month|today|yesterday|on)\b", " ", low))
    return c if c != "other" and re.search(r"\bon\s+\w+", low) else None


def logged_order(e: dict[str, Any]) -> float:
    v = e.get("logged")
    return float(v) if isinstance(v, (int, float)) else 0.0


class MoneyStore:
    def __init__(self, data_dir: Path) -> None:
        self.file = data_dir / "money.json"
        self._lock = threading.Lock()

    def read(self) -> dict[str, Any]:
        try:
            d = json.loads(self.file.read_text("utf-8"))
        except (OSError, ValueError):
            d = {}
        if not isinstance(d, dict):
            d = {}
        entries = [e for e in d.get("entries", []) if isinstance(e, dict) and isinstance(e.get("amount"), (int, float)) and isinstance(e.get("day"), str)]
        budget = d.get("budget")
        return {"currency": d.get("currency") if isinstance(d.get("currency"), str) and len(d["currency"]) <= 4 else CURRENCY,
                "budget": budget if isinstance(budget, (int, float)) and 0 < budget <= MAX_AMOUNT else None, "entries": entries}

    def _write(self, d: dict[str, Any]) -> None:
        tmp = self.file.with_suffix(".tmp")
        tmp.write_text(json.dumps(d, indent=1, ensure_ascii=False), "utf-8")
        tmp.replace(self.file)

    def add(self, amount: float, note: str, category: str, day: str) -> dict[str, Any]:
        e = {"id": uuid.uuid4().hex[:10], "amount": round(amount, 2), "note": note[:80], "category": category if category in LABELS else "other", "day": day,
             "logged": round(time.time(), 3)}
        with self._lock:
            d = self.read()
            d["entries"] = (d["entries"] + [e])[-MAX_ENTRIES:]
            self._write(d)
        return e

    def remove(self, entry_id: str) -> dict[str, Any] | None:
        with self._lock:
            d = self.read()
            hit = next((e for e in d["entries"] if e.get("id") == entry_id), None)
            if hit:
                d["entries"] = [e for e in d["entries"] if e.get("id") != entry_id]
                self._write(d)
            return hit

    def restore(self, entry: dict[str, Any]) -> None:
        with self._lock:
            d = self.read()
            if not any(e.get("id") == entry["id"] for e in d["entries"]):
                d["entries"] = sorted(d["entries"] + [entry], key=logged_order)[-MAX_ENTRIES:]
                self._write(d)

    def set_budget(self, amount: float | None) -> float | None:
        with self._lock:
            d = self.read()
            old = d["budget"]
            d["budget"] = round(amount, 2) if amount else None
            self._write(d)
            return old

    def between(self, first: str, last: str, category: str | None = None) -> list[dict[str, Any]]:
        return [e for e in self.read()["entries"] if first <= e["day"] <= last and (category is None or e.get("category") == category)]


def summary(store: MoneyStore, text: str, today: str) -> str:
    d = store.read()
    cur = d["currency"]
    label, first, last = period_of(text, today)
    cat = category_filter(text)
    rows = store.between(first, last, cat)
    span = label + (f" on {LABELS[cat].lower()}" if cat else "")
    if not rows:
        return f"{span}: nothing logged. Tell me when you spend, like “spent 250 on lunch”."
    total = sum(e["amount"] for e in rows)
    n = len(rows)
    out = [f"{span}: {money(total, cur)} across {n} expense{'s' if n != 1 else ''}."]
    if not cat:
        by: dict[str, float] = {}
        for e in rows:
            by[e.get("category", "other")] = by.get(e.get("category", "other"), 0) + e["amount"]
        out.append(", ".join(f"{LABELS.get(c, 'Other')} {money(v, cur)}" for c, v in sorted(by.items(), key=lambda x: -x[1])) + ".")
    big = max(rows, key=lambda e: e["amount"])
    if n > 1:
        out.append(f"Biggest: {money(big['amount'], cur)} on {big['note']} ({_short(big['day'])}).")
    line = budget_line(store, today, always=True) if label == "This month" and not cat else None
    if line:
        out.append(line)
    return " ".join(out)


def budget_line(store: MoneyStore, today: str, always: bool = False) -> str | None:
    """Where the month stands against the budget; for the briefing, only from 80% used."""
    d = store.read()
    if not d["budget"]:
        return None
    t = date.fromisoformat(today)
    spent = sum(e["amount"] for e in store.between(t.replace(day=1).isoformat(), today))
    pct = spent / d["budget"] * 100
    if not always and pct < 80:
        return None
    left = d["budget"] - spent
    days_left = monthrange(t.year, t.month)[1] - t.day
    cur = d["currency"]
    if left < 0:
        return f"Budget: {money(spent, cur)} of {money(d['budget'], cur)} this month, {money(-left, cur)} over."
    return f"Budget: {money(spent, cur)} of {money(d['budget'], cur)} this month ({pct:.0f}%), {money(left, cur)} left for {days_left} day{'s' if days_left != 1 else ''}."


def _short(day: str) -> str:
    d = date.fromisoformat(day)
    return f"{d.strftime('%b')} {d.day}"


def describe(e: dict[str, Any], cur: str = CURRENCY) -> str:
    return f"{money(e['amount'], cur)} on {e['note']} ({LABELS.get(e.get('category', 'other'), 'Other')}, {_short(e['day'])})"
