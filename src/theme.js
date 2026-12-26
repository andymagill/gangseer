// Runs before the page is drawn, so that a chosen theme never flashes the other one.
const root = document.documentElement;
const night = matchMedia("(prefers-color-scheme: dark)");

function saved() {
	try {
		return localStorage.getItem("theme");
	} catch {
		return null; // Storage is blocked.
	}
}

function current() {
	return root.dataset.theme ?? (night.matches ? "night" : "day");
}

function applyChoice() {
	const choice = saved();
	if (choice === "day" || choice === "night") {
		root.dataset.theme = choice;
	}
}

/**
 * The street's time of day on the last page, which may differ from the theme. The still picture
 * follows it until the street moves. src/street/saved.ts says what the entry holds.
 */
function applyStreetHour() {
	try {
		const hour = JSON.parse(sessionStorage.getItem("street"))?.city?.hour;
		if (typeof hour === "number") {
			root.dataset.street = hour > 6 && hour < 18.75 ? "day" : "night";
		}
	} catch {
		// Storage is blocked or damaged. The still picture follows the theme.
	}
}

applyChoice();
applyStreetHour();

// Browsers that can blend one page into the next keep the last page's header on the screen, as
// site.css asks. It goes once this page's street is drawn, so that nothing else shows between.
addEventListener("pagereveal", ({ viewTransition }) => {
	if (!viewTransition) {
		return;
	}
	// Ending it early counts as an error, which is meant here.
	viewTransition.ready.catch(() => {});
	if (document.querySelector("#street[data-state]") === null) {
		document.addEventListener("street-ready", () => viewTransition.skipTransition(), {
			once: true,
		});
	} else {
		viewTransition.skipTransition();
	}
});

document.addEventListener("DOMContentLoaded", () => {
	const button = document.getElementById("theme");
	if (button === null) {
		return;
	}
	const label = () => {
		button.textContent = current() === "night" ? "Day" : "Night";
		button.setAttribute("aria-label", `${button.textContent} colors`);
	};
	button.addEventListener("click", () => {
		root.dataset.theme = current() === "night" ? "day" : "night";
		try {
			localStorage.setItem("theme", root.dataset.theme);
		} catch {
			// The choice lasts for this page only.
		}
		label();
	});
	night.addEventListener("change", label);
	// The Back button can bring back a page from before the last switch.
	addEventListener("pageshow", ({ persisted }) => {
		if (persisted) {
			applyChoice();
			label();
		}
	});
	label();
	button.hidden = false;
});
