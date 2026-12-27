// For pages with a list and a panel beside it. Runs before the page is drawn, so that neither the
// list nor the panel jumps from one look to the other. Without it, a list is in rows and its panel
// is open. src/site.css reads both choices from the root element.
// It has a scope of its own, because src/theme.js uses some of the same names.
(() => {
	const root = document.documentElement;
	const phone = matchMedia("(max-width: 860px)"); // As in src/site.css.

	/** On a phone the panel covers the list, so it starts closed on every page. */
	let openOnPhone = false;

	function saved(name) {
		try {
			return localStorage.getItem(name);
		} catch {
			return null; // Storage is blocked.
		}
	}

	function save(name, value) {
		try {
			localStorage.setItem(name, value);
		} catch {
			// The choice lasts for this page only.
		}
	}

	function applyChoices() {
		root.dataset.view = saved("view") === "cards" ? "cards" : "rows";
		const isOpen = phone.matches ? openOnPhone : saved("side") !== "closed";
		root.dataset.side = isOpen ? "open" : "closed";
	}

	applyChoices();

	document.addEventListener("DOMContentLoaded", () => {
		const side = document.getElementById("side");
		const toggle = document.getElementById("side-toggle");
		const views = document.querySelectorAll("button[data-shows]");

		const label = () => {
			for (const button of views) {
				button.setAttribute("aria-pressed", String(button.dataset.shows === root.dataset.view));
			}
			toggle?.setAttribute("aria-expanded", String(root.dataset.side === "open"));
		};

		for (const button of views) {
			button.addEventListener("click", () => {
				root.dataset.view = button.dataset.shows;
				save("view", root.dataset.view);
				label();
			});
		}

		const setSide = (isOpen) => {
			root.dataset.side = isOpen ? "open" : "closed";
			if (phone.matches) {
				openOnPhone = isOpen;
			} else {
				save("side", root.dataset.side);
			}
			label();
		};

		const closeOnPhone = () => {
			if (phone.matches && openOnPhone) {
				setSide(false);
			}
		};

		if (side !== null && toggle !== null) {
			toggle.disabled = false;
			toggle.addEventListener("click", () => {
				setSide(root.dataset.side !== "open");
				// The panel opens downward, so its bar goes to the top of the screen first.
				const { top } = side.getBoundingClientRect();
				if (phone.matches && openOnPhone && top > 0) {
					scrollBy({ top, behavior: "instant" });
				}
			});
			side.addEventListener("keydown", ({ key }) => {
				if (key === "Escape" && phone.matches && openOnPhone) {
					setSide(false);
					toggle.focus();
				}
			});
			// What it covers must not have the focus.
			side.addEventListener("focusout", ({ relatedTarget }) => {
				if (relatedTarget !== null && !side.contains(relatedTarget)) {
					closeOnPhone();
				}
			});
		}

		const sort = document.getElementById("sort");
		document.addEventListener("click", ({ target }) => {
			if (side !== null && !side.contains(target)) {
				closeOnPhone();
			}
			if (sort !== null && !sort.contains(target)) {
				sort.open = false;
			}
		});
		sort?.addEventListener("keydown", ({ key }) => {
			if (key === "Escape" && sort.open) {
				sort.open = false;
				sort.querySelector("summary").focus();
			}
		});

		phone.addEventListener("change", () => {
			openOnPhone = false;
			applyChoices();
			label();
		});
		// The Back button can bring back a page from before the last choice.
		addEventListener("pageshow", ({ persisted }) => {
			if (persisted) {
				openOnPhone = false;
				applyChoices();
				label();
			}
		});
		label();
	});
})();
