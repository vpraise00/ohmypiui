// OhmyPiUI artifact kit: small SVG charts drawn from a JSON spec.
//   <div class="chart" data-chart='{"type":"line","x":["A","B"],"series":[{"name":"S","data":[1,2]}]}'></div>
//   Kit.chart(element, spec)   // the same from script; returns { update(spec) }
(function () {
	"use strict";
	var NS = "http://www.w3.org/2000/svg";
	function el(tag, attrs, text) {
		var n = document.createElementNS(NS, tag);
		for (var k in attrs) if (attrs[k] != null) n.setAttribute(k, attrs[k]);
		if (text != null) n.textContent = text;
		return n;
	}
	function html(tag, cls, text) {
		var n = document.createElement(tag);
		if (cls) n.className = cls;
		if (text != null) n.textContent = text;
		return n;
	}
	function fmt(v, digits) {
		if (v == null || isNaN(v)) return "–";
		if (digits != null) return Number(v).toFixed(digits);
		var a = Math.abs(v);
		if (a >= 10000) return Math.round(v).toLocaleString();
		return String(Math.round(v * 10) / 10);
	}
	// Close enough for layout: full-width glyphs take the whole em, the rest a bit over half.
	function textWidth(text, px) {
		var w = 0;
		String(text).split("").forEach(function (ch) {
			w += ch.charCodeAt(0) > 0x2e7f ? px : px * 0.6;
		});
		return w;
	}
	function niceStep(range, count) {
		var raw = range / Math.max(1, count);
		var mag = Math.pow(10, Math.floor(Math.log10(raw)));
		var n = raw / mag;
		return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag;
	}
	function colorOf(s, i) {
		return s.color || "var(--series-" + ((i % 6) + 1) + ")";
	}

	function draw(root, spec) {
		root.textContent = "";
		root.classList.add("chart");
		var type = spec.type || "line";
		var xs = spec.x || [];
		var series = (spec.series || []).map(function (s, i) {
			return Object.assign({}, s, { color: colorOf(s, i), data: s.data || [] });
		});
		var refs = spec.refs || [];
		var unit = spec.unit || "";
		var n = xs.length;
		if (type === "donut") return donut(root, spec, series.length ? series : null);

		// legend
		if (spec.legend !== false && (series.length > 1 || refs.length)) {
			var lg = html("div", "legend");
			series.forEach(function (s) {
				var item = html("span");
				var mark = html("i", type === "bar" ? "box" : s.dashed ? "dashed" : "");
				mark.style.color = s.color;
				item.appendChild(mark);
				item.appendChild(document.createTextNode(s.name || ""));
				lg.appendChild(item);
			});
			refs.forEach(function (r) {
				if (!r.name) return;
				var item = html("span");
				var mark = html("i", "dashed");
				mark.style.color = "var(--ref)";
				item.appendChild(mark);
				item.appendChild(document.createTextNode(r.name));
				lg.appendChild(item);
			});
			root.appendChild(lg);
		}

		var W = Math.max(280, root.clientWidth || 640);
		var H = spec.height || 300;
		var m = { l: 40, r: 14, t: 18, b: 30 };
		var pw = W - m.l - m.r;
		var ph = H - m.t - m.b;

		var vals = [];
		series.forEach(function (s) {
			s.data.forEach(function (v) {
				if (v != null) vals.push(v);
			});
		});
		refs.forEach(function (r) {
			vals.push(r.value);
		});
		var lo = spec.yMin != null ? spec.yMin : Math.min(0, Math.min.apply(null, vals.concat([0])));
		var hiRaw = spec.yMax != null ? spec.yMax : Math.max.apply(null, vals.concat([1]));
		var step = niceStep(hiRaw - lo || 1, 4);
		var hi = spec.yMax != null ? spec.yMax : Math.ceil((hiRaw * 1.08) / step) * step;
		var y = function (v) {
			return m.t + ph - ((v - lo) / (hi - lo || 1)) * ph;
		};
		var bw = pw / Math.max(1, n);
		var x = function (i) {
			return m.l + bw * (i + 0.5);
		};

		var svg = el("svg", { viewBox: "0 0 " + W + " " + H, height: H, role: "img", "aria-label": spec.title || "chart" });
		root.appendChild(svg);

		// hover bands sit under everything
		var bands = xs.map(function (_, i) {
			var b = el("rect", { class: "c-band", x: m.l + bw * i + 2, y: m.t - 8, width: Math.max(0, bw - 4), height: ph + m.b + 4, rx: 6 });
			svg.appendChild(b);
			return b;
		});

		for (var v = lo; v <= hi + step / 1000; v += step) {
			svg.appendChild(el("line", { class: v === lo ? "c-axis" : "c-grid", x1: m.l, x2: W - m.r, y1: y(v), y2: y(v) }));
			svg.appendChild(el("text", { x: m.l - 8, y: y(v) + 4, "text-anchor": "end" }, fmt(v)));
		}
		var every = Math.ceil(n / Math.max(1, Math.floor(pw / 64)));
		xs.forEach(function (label, i) {
			if (i % every) return;
			svg.appendChild(el("text", { class: "c-xlabel", x: x(i), y: H - 9, "text-anchor": "middle" }, label));
		});

		// Reference labels claim their space first; value labels that would land on one are left out.
		var taken = [];
		refs.forEach(function (r) {
			svg.appendChild(el("line", { class: "c-ref", x1: m.l, x2: W - m.r, y1: y(r.value), y2: y(r.value) }));
			var label = r.label != null ? r.label : (r.name ? r.name + " " : "") + fmt(r.value) + unit;
			var left = r.align === "left";
			var lx = left ? m.l + 6 : W - m.r - 6;
			var ly = y(r.value) + (r.below ? 15 : -7);
			var lw = textWidth(label, 11.5);
			taken.push({ x1: (left ? lx : lx - lw) - 4, x2: (left ? lx + lw : lx) + 4, y1: ly - 12, y2: ly + 4 });
			svg.appendChild(el("text", { class: "c-reflabel", x: lx, y: ly, "text-anchor": left ? "start" : "end" }, label));
		});
		var value = function (text, cx, by, thin) {
			var w = textWidth(text, thin ? 11 : 12.5) / 2;
			for (var k = 0; k < taken.length; k++) {
				var t = taken[k];
				if (cx + w > t.x1 && cx - w < t.x2 && by > t.y1 && by - 11 < t.y2) return;
			}
			svg.appendChild(el("text", { class: "c-value" + (thin ? " thin" : ""), x: cx, y: by, "text-anchor": "middle" }, text));
		};

		var showValues = spec.labels != null ? spec.labels : n * series.length <= 28;
		if (type === "bar") {
			var gw = Math.min(bw * 0.72, 46 * series.length);
			var one = gw / Math.max(1, series.length);
			// Labels wider than their bar would run into the neighbour's: the tooltip carries the values then.
			if (showValues && series.length > 1) {
				var widest = 0;
				series.forEach(function (s) {
					s.data.forEach(function (val) {
						if (val != null) widest = Math.max(widest, textWidth(fmt(val), series.length > 2 ? 11 : 12.5));
					});
				});
				if (widest > one + 1) showValues = false;
			}
			series.forEach(function (s, si) {
				s.data.forEach(function (val, i) {
					if (val == null) return;
					var x0 = x(i) - gw / 2 + one * si + 1.5;
					var y0 = y(Math.max(val, lo));
					var h = Math.max(1, y(lo) - y0);
					var r = Math.min(5, (one - 3) / 2, h);
					svg.appendChild(el("path", { fill: s.color, d: "M" + x0 + "," + (y0 + h) + "v" + -(h - r) + "q0," + -r + " " + r + "," + -r + "h" + (one - 3 - 2 * r) + "q" + r + ",0 " + r + "," + r + "v" + (h - r) + "z" }));
					if (showValues) value(fmt(val), x0 + (one - 3) / 2, y0 - 6, series.length > 2);
				});
			});
		} else {
			series.forEach(function (s, si) {
				var d = "";
				var area = "";
				var pen = false;
				var first = null;
				var last = null;
				s.data.forEach(function (val, i) {
					if (val == null) {
						pen = false;
						return;
					}
					d += (pen ? "L" : "M") + x(i) + "," + y(val);
					if (first == null) first = i;
					last = i;
					pen = true;
				});
				if (type === "area" && first != null) {
					area = d + "L" + x(last) + "," + y(lo) + "L" + x(first) + "," + y(lo) + "Z";
					svg.appendChild(el("path", { d: area, fill: s.color, opacity: 0.12 }));
				}
				svg.appendChild(el("path", { d: d, fill: "none", stroke: s.color, "stroke-width": s.thin ? 1.6 : 2.6, "stroke-linejoin": "round", "stroke-linecap": "round", "stroke-dasharray": s.dashed ? "5 4" : null }));
				s.data.forEach(function (val, i) {
					if (val == null) return;
					svg.appendChild(el("circle", { class: "c-dot", cx: x(i), cy: y(val), r: s.thin ? 3 : 4.5, fill: s.color }));
					if (!showValues) return;
					// Labels go above the line unless another series is right there.
					var above = true;
					var twin = false;
					series.forEach(function (o, oi) {
						if (oi === si || o.data[i] == null) return;
						if (oi < si && Math.abs(y(val) - y(o.data[i])) < 6) twin = true;
						var gap = y(val) - y(o.data[i]);
						if (gap > 0 && gap < 22) above = false;
					});
					// Two series at the same point share one label.
					if (!twin) value(fmt(val), x(i), y(val) + (above ? -10 : 19), s.thin);
				});
			});
		}

		// tooltip
		var tip = html("div", "c-tip");
		root.appendChild(tip);
		var show = function (i, ev) {
			bands.forEach(function (b, bi) {
				b.classList.toggle("on", bi === i);
			});
			tip.textContent = "";
			tip.appendChild(html("b", "", xs[i]));
			series.forEach(function (s) {
				var row = html("div");
				var dot = html("i");
				dot.style.background = s.color;
				row.appendChild(dot);
				row.appendChild(document.createTextNode(s.name || ""));
				row.appendChild(html("span", "", fmt(s.data[i]) + (s.data[i] == null ? "" : s.unit != null ? s.unit : unit)));
				tip.appendChild(row);
			});
			var note = spec.notes && spec.notes[i];
			if (note) tip.appendChild(html("p", "", note));
			tip.classList.add("on");
			var box = root.getBoundingClientRect();
			var px = ev.clientX - box.left;
			var py = ev.clientY - box.top;
			var tw = tip.offsetWidth;
			tip.style.left = Math.max(0, Math.min(box.width - tw, px + (px + tw + 20 > box.width ? -tw - 14 : 14))) + "px";
			tip.style.top = Math.max(0, py - tip.offsetHeight - 10) + "px";
		};
		var hide = function () {
			bands.forEach(function (b) {
				b.classList.remove("on");
			});
			tip.classList.remove("on");
		};
		var over = el("rect", { x: m.l, y: 0, width: pw, height: H, fill: "transparent" });
		svg.appendChild(over);
		over.addEventListener("pointermove", function (ev) {
			var box = svg.getBoundingClientRect();
			var i = Math.floor((((ev.clientX - box.left) / box.width) * W - m.l) / bw);
			if (i >= 0 && i < n) show(i, ev);
		});
		over.addEventListener("pointerleave", hide);
	}

	function donut(root, spec, series) {
		var items = spec.items || (series || []).map(function (s) {
			return { name: s.name, value: s.data[0], color: s.color };
		});
		var total = items.reduce(function (a, b) {
			return a + (b.value || 0);
		}, 0) || 1;
		var size = spec.height || 200;
		var r = size / 2 - 14;
		var c = 2 * Math.PI * r;
		var wrap = html("div", "row");
		var svg = el("svg", { viewBox: "0 0 " + size + " " + size, width: size, height: size, style: "width:" + size + "px;flex:none" });
		var off = 0;
		var lg = html("div", "stack");
		items.forEach(function (it, i) {
			var color = colorOf(it, i);
			var len = ((it.value || 0) / total) * c;
			svg.appendChild(el("circle", { cx: size / 2, cy: size / 2, r: r, fill: "none", stroke: color, "stroke-width": 20, "stroke-dasharray": Math.max(0, len - 2) + " " + c, "stroke-dashoffset": -off, transform: "rotate(-90 " + size / 2 + " " + size / 2 + ")" }));
			off += len;
			var row = html("span", "row");
			var mark = html("i", "pill plain");
			mark.style.cssText = "width:10px;height:10px;padding:0;background:" + color;
			row.appendChild(mark);
			row.appendChild(document.createTextNode((it.name || "") + " "));
			row.appendChild(html("b", "num", fmt(it.value) + (spec.unit || "") + " · " + Math.round(((it.value || 0) / total) * 100) + "%"));
			lg.appendChild(row);
		});
		if (spec.center != null) {
			var t = el("text", { x: size / 2, y: size / 2 + 8, "text-anchor": "middle", style: "font-size:24px;font-weight:800;fill:var(--text)" }, spec.center);
			svg.appendChild(t);
		}
		wrap.appendChild(svg);
		wrap.appendChild(lg);
		root.appendChild(wrap);
	}

	function chart(root, spec) {
		var current = spec;
		var width = 0;
		var render = function () {
			width = root.clientWidth;
			try {
				draw(root, current);
			} catch (err) {
				root.textContent = "chart: " + (err && err.message ? err.message : err);
			}
		};
		render();
		if (typeof ResizeObserver !== "undefined")
			new ResizeObserver(function () {
				if (Math.abs(root.clientWidth - width) > 4) render();
			}).observe(root);
		return {
			update: function (next) {
				current = next;
				render();
			},
		};
	}

	function init() {
		document.querySelectorAll("[data-chart]").forEach(function (node) {
			if (node.__kit) return;
			try {
				node.__kit = chart(node, JSON.parse(node.getAttribute("data-chart")));
			} catch (err) {
				node.textContent = "chart: invalid JSON in data-chart (" + err.message + ")";
			}
		});
		// Tabs: <div class="tabs" data-tabs><button data-tab="a">…</button></div> shows [data-panel="a"].
		document.querySelectorAll("[data-tabs]").forEach(function (tabs) {
			var buttons = [].slice.call(tabs.querySelectorAll("[data-tab]"));
			var pick = function (id) {
				buttons.forEach(function (b) {
					b.setAttribute("aria-selected", String(b.getAttribute("data-tab") === id));
				});
				document.querySelectorAll("[data-panel]").forEach(function (p) {
					if (buttons.some(function (b) { return b.getAttribute("data-tab") === p.getAttribute("data-panel"); })) p.hidden = p.getAttribute("data-panel") !== id;
				});
				window.dispatchEvent(new Event("resize"));
			};
			buttons.forEach(function (b) {
				b.addEventListener("click", function () {
					pick(b.getAttribute("data-tab"));
				});
			});
			if (buttons[0]) pick((tabs.querySelector('[aria-selected="true"]') || buttons[0]).getAttribute("data-tab"));
		});
	}

	window.Kit = { chart: chart, init: init, fmt: fmt };
	if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
	else init();
})();
