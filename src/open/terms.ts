import { html } from "../html.ts";
import { layout } from "../layout.ts";

const repository = "https://github.com/andymagill/gangseer";

/** Change the date whenever the terms change. */
export function termsPage(): string {
	return layout({
		title: "Terms for the community data - Gangseer",
		description: "What you may do with the community data on Gangseer, and what needs permission.",
		content: html`<article class="panel prose">
			<h1>Terms for the community data</h1>
			<p class="quiet">Last changed on 26 December 2026.</p>
			<p>
				These terms cover the community data on Gangseer: the list of communities, and everything we
				show about each one, such as its name, address, summary, kind, language, region, games,
				tags, links, mentions, numbers, signals and status. By using the list or the page of a
				community, you agree to them.
			</p>
			<p>They don't cover these, which have terms of their own:</p>
			<ul class="bullets">
				<li>
					The code of the site, which is under the
					<a href="${repository}/blob/main/LICENSE">Apache License 2.0</a>.
				</li>
				<li>
					The logo and the drawn art. All rights are reserved, and the
					<a href="${repository}/blob/main/CREDITS.md">credits</a> list who made each picture.
				</li>
				<li>
					The communities themselves. What is on their own sites belongs to them and the people who
					post there.
				</li>
			</ul>
			<h2>What you may do</h2>
			<ul class="bullets">
				<li>Use the list to find communities, and visit them.</li>
				<li>Link to any page on Gangseer, including the page of a community.</li>
				<li>
					Share or quote what we show about a few communities at a time, for example in a post, an
					article or a forum thread. Credit it as "Source: Gangseer", with a link to the page you
					took it from.
				</li>
				<li>
					If you run a community, show what we say about yours on your own site, with the same
					credit.
				</li>
				<li>
					Put the badge of a community on a web page, with the code from its page here. Its link is
					the credit. The badge reports what we have seen. It doesn't mean that we recommend the
					community, or that the community chose us.
				</li>
			</ul>
			<h2>What needs our permission first</h2>
			<p>Do these only after we have said yes in writing:</p>
			<ul class="bullets">
				<li>
					Copy the data in bulk. That includes downloading or collecting it with a program, and
					copying a large part of it by hand, even when it is spread over many visits.
				</li>
				<li>
					Get around the visitor check or its limits, or open what is behind it with a program. That
					goes for what our <a href="/robots.txt">robots.txt</a> closes to crawlers too.
				</li>
				<li>
					Publish, sell or pass on a copy of the list or a large part of it, or use it to build
					another list, directory, map or database.
				</li>
				<li>
					Use the data to train, test or improve machine learning or artificial intelligence, or add
					it to a dataset.
				</li>
				<li>Use the data to contact, follow or build profiles of people.</li>
			</ul>
			<p>
				To ask, <a href="${repository}/issues">open an issue on GitHub</a>. Say what you want to do,
				and with how much of the data. Issues are public, so leave out anything private.
			</p>
			<h2>Data from other sources</h2>
			<p>
				Some facts come from directories and other sources that have terms of their own. Each page
				credits its sources below the facts. Their terms apply as well as ours, and we can't give
				you a right that a source didn't give us.
			</p>
			<h2>How far you can rely on it</h2>
			<p>
				Our crawler reads the numbers from the public pages of each community, and they can be
				wrong, late or incomplete. Every number says where it came from and how old it is.
			</p>
			<p>
				We offer the data as it is, with no promise that it is correct, complete or fit for any
				purpose. We don't run the communities that we list, and we aren't responsible for what they
				do or say, or for what is on their sites. As far as the law allows, we aren't liable for any
				loss that comes from using the data.
			</p>
			<h2>If you run a community</h2>
			<p>
				If something in your listing is wrong, <a href="/report">report it</a>, and a person will
				look. To keep our crawler off your site, see <a href="/crawler">how to keep it out</a>.
			</p>
			<h2>Changes</h2>
			<p>
				We may change these terms. The date at the top says when they last changed, and a change
				applies from that date. The <a href="/privacy">privacy notice</a> says what we keep about
				visitors.
			</p>
		</article>`,
	});
}
