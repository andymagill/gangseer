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

const choice = saved();
if (choice === "day" || choice === "night") {
	root.dataset.theme = choice;
}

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
	label();
	button.hidden = false;
});
