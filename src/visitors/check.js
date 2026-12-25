// Turnstile calls this by name once the browser has passed.
globalThis.checkPassed = () => {
	// Coming from this same page means that the last try didn't open it, for example because cookies
	// are blocked. Trying again waits for a click then, so that the page can't reload forever.
	if (document.referrer === location.href) {
		document.getElementById("check-again").hidden = false;
	} else {
		document.getElementById("check").submit();
	}
};
