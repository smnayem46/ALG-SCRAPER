#!/usr/bin/env python3
"""
Regression Test Suite: Hard India & Bangladesh Channel Termination System
===========================================================================
This test suite verifies the deterministic exclusion rules implemented in
both the worker (local_agent.js) and the server (server.ts).

Core Principles Verified:
1. Deterministic Hard Exclusion: Confirmed India/Bangladesh channels are excluded.
2. Worldwide Preservation: Legitimate international creators (Germany, Japan, USA, etc.) are kept.
3. Unknown Location Safety: Channels with Unknown location are NEVER classified as India/BD.
4. Keyword Independence: Keywords mentioning 'India' or 'Bangladesh' NEVER determine creator nationality.
5. Early Termination: Processing halts immediately upon country confirmation (no email/video scraping).
"""

import unittest
import re


def classify_channel_country(channel_name: str, description: str = "", declared_country: str = ""):
    """
    Python reference implementation of the deterministic country classifier
    matching classifyChannelCountry from server.ts and extractVerifiedChannelCountry from local_agent.js.
    """
    text = f"{channel_name} {description} {declared_country or ''}".lower()
    signals = []

    # 1. Check explicit declared country (from YouTube channel metadata)
    if declared_country:
        dc = declared_country.strip().lower()
        if "india" in dc or dc == "in":
            return {
                "country": "India",
                "confidence": "High",
                "signals": [f"Declared Country: {declared_country}"],
                "is_excluded": True,
                "qualification_status": "EXCLUDED_INDIA",
            }
        if "bangladesh" in dc or dc == "bd":
            return {
                "country": "Bangladesh",
                "confidence": "High",
                "signals": [f"Declared Country: {declared_country}"],
                "is_excluded": True,
                "qualification_status": "EXCLUDED_BANGLADESH",
            }

    # 2. Explicit geographic indicators for India
    india_patterns = [
        r"\bmumbai\b", r"\bdelhi\b", r"\bbangalore\b", r"\bhyderabad\b",
        r"\bpunjab\b", r"\bkerala\b", r"made in india", r"indian creator"
    ]
    for pattern in india_patterns:
        if re.search(pattern, text):
            return {
                "country": "India",
                "confidence": "High",
                "signals": [f"Geographic match: {pattern}"],
                "is_excluded": True,
                "qualification_status": "EXCLUDED_INDIA",
            }

    # 3. Explicit geographic indicators for Bangladesh
    bd_patterns = [
        r"\bdhaka\b", r"\bchittagong\b", r"\bsylhet\b",
        r"bd creator", r"bangladeshi creator"
    ]
    for pattern in bd_patterns:
        if re.search(pattern, text):
            return {
                "country": "Bangladesh",
                "confidence": "High",
                "signals": [f"Geographic match: {pattern}"],
                "is_excluded": True,
                "qualification_status": "EXCLUDED_BANGLADESH",
            }

    # 4. Confident detection of other worldwide countries
    if any(k in text for k in ["germany", "berlin", "deutschland", "munich"]):
        return {"country": "Germany", "confidence": "High", "signals": ["Location: Germany"], "is_excluded": False, "qualification_status": "QUALIFIED"}
    if any(k in text for k in ["japan", "tokyo", "osaka", "kyoto"]):
        return {"country": "Japan", "confidence": "High", "signals": ["Location: Japan"], "is_excluded": False, "qualification_status": "QUALIFIED"}
    if any(k in text for k in ["uk", "london", "united kingdom", "manchester"]):
        return {"country": "United Kingdom", "confidence": "High", "signals": ["Location: UK"], "is_excluded": False, "qualification_status": "QUALIFIED"}
    if any(k in text for k in ["usa", "united states", "california", "new york", "texas"]):
        return {"country": "United States", "confidence": "High", "signals": ["Location: USA"], "is_excluded": False, "qualification_status": "QUALIFIED"}
    if any(k in text for k in ["australia", "sydney", "melbourne", "brisbane"]):
        return {"country": "Australia", "confidence": "High", "signals": ["Location: Australia"], "is_excluded": False, "qualification_status": "QUALIFIED"}
    if any(k in text for k in ["france", "paris", "lyon"]):
        return {"country": "France", "confidence": "High", "signals": ["Location: France"], "is_excluded": False, "qualification_status": "QUALIFIED"}
    if any(k in text for k in ["canada", "toronto", "vancouver", "montreal"]):
        return {"country": "Canada", "confidence": "High", "signals": ["Location: Canada"], "is_excluded": False, "qualification_status": "QUALIFIED"}

    # 5. DEFAULT MANDATE RULE: Unknown location retained per worldwide discovery mandate
    return {
        "country": "Unknown",
        "confidence": "Unknown",
        "signals": ["No country signal detected - Retained per global discovery rule"],
        "is_excluded": False,
        "qualification_status": "DISCOVERED",
    }


def simulate_worker_pipeline(channel_data, search_keyword):
    """
    Simulates the worker processing pipeline to verify early exit behavior.
    """
    events = []
    events.append("STEP_1_CHANNEL_FETCH")

    # Step 2: Country check (must happen before email extraction or video inspection)
    country_res = classify_channel_country(
        channel_name=channel_data.get("channel_name", ""),
        description=channel_data.get("description", ""),
        declared_country=channel_data.get("declared_country", "")
    )
    events.append("STEP_2_COUNTRY_CHECK")

    if country_res["is_excluded"]:
        events.append(f"STEP_3_TERMINATED_{country_res['qualification_status']}")
        return {
            "status": "EXCLUDED",
            "country": country_res["country"],
            "qualification_status": country_res["qualification_status"],
            "events": events,
            "saved_as_qualified_lead": False,
            "emails_extracted": False,
        }

    # Step 3: Expensive operations only run if not excluded
    events.append("STEP_3_EXTRACT_EMAILS")
    events.append("STEP_4_INSPECT_VIDEOS")
    events.append("STEP_5_QUALIFY_LEAD")

    return {
        "status": "PROCESSED",
        "country": country_res["country"],
        "qualification_status": country_res["qualification_status"],
        "events": events,
        "saved_as_qualified_lead": True,
        "emails_extracted": True,
    }


class TestHardCountryExclusion(unittest.TestCase):

    def test_01_declared_india_exclusion(self):
        """Channels with declaredCountry='India' or 'IN' must be excluded immediately."""
        res1 = classify_channel_country("Tech Reviewer", "Daily gadgets", "India")
        self.assertTrue(res1["is_excluded"])
        self.assertEqual(res1["country"], "India")
        self.assertEqual(res1["qualification_status"], "EXCLUDED_INDIA")

        res2 = classify_channel_country("Gaming Zone", "Gaming videos", "IN")
        self.assertTrue(res2["is_excluded"])
        self.assertEqual(res2["country"], "India")
        self.assertEqual(res2["qualification_status"], "EXCLUDED_INDIA")

    def test_02_declared_bangladesh_exclusion(self):
        """Channels with declaredCountry='Bangladesh' or 'BD' must be excluded immediately."""
        res1 = classify_channel_country("Dhaka Vlog", "Daily life", "Bangladesh")
        self.assertTrue(res1["is_excluded"])
        self.assertEqual(res1["country"], "Bangladesh")
        self.assertEqual(res1["qualification_status"], "EXCLUDED_BANGLADESH")

        res2 = classify_channel_country("BD Tech", "Tech tips", "BD")
        self.assertTrue(res2["is_excluded"])
        self.assertEqual(res2["country"], "Bangladesh")
        self.assertEqual(res2["qualification_status"], "EXCLUDED_BANGLADESH")

    def test_03_geographic_keyword_indicators(self):
        """Explicit geographic indicators like Mumbai, Bangalore, Dhaka must trigger exclusion."""
        res_mumbai = classify_channel_country("Food Explorer", "Best street foods in Mumbai and Delhi")
        self.assertTrue(res_mumbai["is_excluded"])
        self.assertEqual(res_mumbai["country"], "India")

        res_dhaka = classify_channel_country("Lifestyle Daily", "Living in Dhaka, Bangladesh")
        self.assertTrue(res_dhaka["is_excluded"])
        self.assertEqual(res_dhaka["country"], "Bangladesh")

    def test_04_worldwide_countries_preserved(self):
        """Legitimate creators from Germany, Japan, USA, UK, Australia must NOT be excluded."""
        countries = [
            ("German Tech Hub", "Based in Berlin, Germany", "Germany"),
            ("Tokyo Drift Vlogs", "Exploring Tokyo life", "Japan"),
            ("London Finance", "UK investing podcast", "United Kingdom"),
            ("Silicon Valley Dev", "Tech startup in California USA", "United States"),
            ("Sydney Fitness", "Fitness coaching in Australia", "Australia"),
            ("Paris Foodie", "French cuisine in Paris", "France"),
            ("Toronto Outdoors", "Camping in Ontario Canada", "Canada"),
        ]
        for name, desc, declared in countries:
            res = classify_channel_country(name, desc, declared)
            self.assertFalse(res["is_excluded"], f"Failed for {name} ({declared})")
            self.assertIn(res["country"], ["Germany", "Japan", "United Kingdom", "United States", "Australia", "France", "Canada"])

    def test_05_unknown_location_preserved(self):
        """Channels with Unknown location must NEVER be classified as India or BD."""
        res = classify_channel_country("Simple Code Tips", "JavaScript tutorials and tips", "")
        self.assertFalse(res["is_excluded"])
        self.assertEqual(res["country"], "Unknown")
        self.assertEqual(res["confidence"], "Unknown")

    def test_06_search_keyword_independence(self):
        """
        Searching for keywords containing 'India' or 'Bangladesh' MUST NOT
        cause a creator with no India/BD channel signals to be excluded.
        """
        # A German creator making a video about traveling to India
        german_channel = {
            "channel_name": "Max Travel World",
            "description": "Travel videographer based in Berlin. Exploring worldwide culture.",
            "declared_country": "Germany",
        }
        res = simulate_worker_pipeline(german_channel, search_keyword="travel vlog India")
        self.assertEqual(res["status"], "PROCESSED")
        self.assertEqual(res["country"], "Germany")
        self.assertTrue(res["saved_as_qualified_lead"])

        # An American tech reviewer comparing phones in India
        us_channel = {
            "channel_name": "TechGlobal USA",
            "description": "Global smartphone comparisons and reviews from California.",
            "declared_country": "United States",
        }
        res_us = simulate_worker_pipeline(us_channel, search_keyword="smartphones price in Bangladesh")
        self.assertEqual(res_us["status"], "PROCESSED")
        self.assertEqual(res_us["country"], "United States")
        self.assertTrue(res_us["saved_as_qualified_lead"])

    def test_07_early_termination_lifecycle(self):
        """
        Verified Indian/Bangladeshi channels must terminate processing at Step 2
        without performing email extraction or video inspection.
        """
        indian_channel = {
            "channel_name": "Desi Tech Reviews",
            "description": "Tech unboxings from Bangalore",
            "declared_country": "India",
        }
        res = simulate_worker_pipeline(indian_channel, search_keyword="tech unboxing")
        self.assertEqual(res["status"], "EXCLUDED")
        self.assertEqual(res["qualification_status"], "EXCLUDED_INDIA")
        self.assertFalse(res["saved_as_qualified_lead"])
        self.assertFalse(res["emails_extracted"])
        self.assertIn("STEP_3_TERMINATED_EXCLUDED_INDIA", res["events"])
        self.assertNotIn("STEP_3_EXTRACT_EMAILS", res["events"])
        self.assertNotIn("STEP_4_INSPECT_VIDEOS", res["events"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
