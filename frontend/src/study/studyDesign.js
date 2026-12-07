const MAX_PATH_HOPS = 6;

function stableHash(value) {
  let hash = 2166136261;
  for (const char of value) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function rotate(items, amount) {
  return [...items.slice(amount), ...items.slice(0, amount)];
}

export function parseParticipantNumber(value) {
  if (!/^\d+$/.test(String(value || ""))) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

// Twenty-four assignments rotate six repository orders through four blocks.
// Each repository appears in both layouts equally often across the cycle.
export function assignRepositories(repositories, participantNumber) {
  const cycleIndex = (participantNumber - 1) % 24;
  const block = Math.floor(cycleIndex / 6);
  const rotation = cycleIndex % 6;

  return rotate(repositories, rotation).map((repository) => {
    const repositoryIndex = repositories.indexOf(repository);
    const isTopDown = (repositoryIndex + block) % 2 === 0;
    return {
      repository,
      layout: isTopDown ? "tb" : "force",
    };
  });
}

function makeOptions(values, correctValue, seed) {
  const unique = [...new Set(values)];
  const options = unique
    .map((value) => ({ value: String(value), label: String(value) }))
    .sort((a, b) => stableHash(`${seed}:${a.value}`) - stableHash(`${seed}:${b.value}`));

  return { options, correctAnswer: String(correctValue) };
}

function directImportQuestion(nodes, seed) {
  const candidates = nodes
    .filter((node) => node.dependsOn.length >= 2 && node.dependsOn.length <= 6)
    .sort((a, b) => a.id.localeCompare(b.id));
  const node = candidates[stableHash(seed) % candidates.length];
  const count = node.dependsOn.length;
  const choices = [count - 2, count - 1, count, count + 1, count + 2].filter(
    (value) => value >= 0
  );
  const { options, correctAnswer } = makeOptions(choices, count, `${seed}:choices`);

  return {
    id: "direct-import-count",
    kind: "count",
    prompt: `How many files does ${node.label} import directly?`,
    options,
    correctAnswer,
  };
}

function shortestPathQuestions(nodes, seed) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const adjacency = new Map(
    nodes.map((node) => [node.id, [...node.dependsOn].sort((a, b) => a.localeCompare(b))])
  );
  const pairs = [];

  for (const start of nodes) {
    const distances = new Map([[start.id, 0]]);
    const shortestPaths = new Map([[start.id, [[start.id]]]]);
    const queue = [start.id];

    for (let index = 0; index < queue.length; index += 1) {
      const current = queue[index];
      const distance = distances.get(current);
      if (distance >= MAX_PATH_HOPS) continue;

      for (const next of adjacency.get(current) || []) {
        const nextDistance = distance + 1;
        const currentPaths = shortestPaths.get(current) || [];
        if (!distances.has(next)) {
          distances.set(next, nextDistance);
          shortestPaths.set(next, []);
          queue.push(next);
        }
        if (distances.get(next) === nextDistance) {
          const nextPaths = shortestPaths.get(next);
          for (const path of currentPaths) {
            if (nextPaths.length >= 2) break;
            nextPaths.push([...path, next]);
          }
        }
      }
    }

    for (const [end, distance] of distances) {
      const paths = shortestPaths.get(end) || [];
      if (distance >= 2 && distance <= 4 && paths.length === 1) {
        pairs.push({ start: start.id, end, distance, shortest: paths[0] });
      }
    }
  }

  pairs.sort(
    (a, b) =>
      stableHash(`${seed}:${a.start}:${a.end}`) -
      stableHash(`${seed}:${b.start}:${b.end}`)
  );

  for (const pair of pairs) {
    const paths = [pair.shortest];
    const maxHops = pair.distance + 2;
    const walk = (current, path) => {
      if (paths.length >= 4) return;
      if (current === pair.end) {
        if (!paths.some((candidate) => candidate.join("\0") === path.join("\0"))) {
          paths.push(path);
        }
        return;
      }
      if (path.length - 1 >= maxHops) return;

      for (const next of adjacency.get(current) || []) {
        if (!path.includes(next)) walk(next, [...path, next]);
        if (paths.length >= 4) return;
      }
    };
    walk(pair.start, [pair.start]);

    const distinct = [...new Map(paths.map((path) => [path.join("\0"), path])).values()];
    if (distinct.length < 4 || distinct.filter((path) => path.length === pair.distance + 1).length !== 1) {
      continue;
    }

    const rendered = distinct.map((path) =>
      path.map((id) => byId.get(id)?.label || id).join(" → ")
    );
    if (new Set(rendered).size < 4) continue;

    const choices = rendered
      .map((value) => ({ value, label: value }))
      .sort((a, b) => stableHash(`${seed}:path:${a.value}`) - stableHash(`${seed}:path:${b.value}`));
    const correctAnswer = pair.shortest.map((id) => byId.get(id)?.label || id).join(" → ");

    return {
      id: "shortest-import-path",
      kind: "path",
      prompt: `Which sequence gives the shortest import path from ${byId.get(pair.start).label} to ${byId.get(pair.end).label}?`,
      options: choices,
      correctAnswer,
    };
  }

  throw new Error(`No unambiguous shortest-path question found for ${seed}.`);
}

function mostImportedQuestion(nodes, seed) {
  const ranked = [...nodes].sort(
    (a, b) => b.usedBy.length - a.usedBy.length || a.id.localeCompare(b.id)
  );
  const highest = ranked[0]?.usedBy.length || 0;
  const winners = ranked.filter((node) => node.usedBy.length === highest);
  if (winners.length !== 1) {
    throw new Error(`The most-imported file is tied for ${seed}.`);
  }

  const distractors = ranked.filter((node) => node.id !== winners[0].id).slice(0, 3);
  const options = [winners[0], ...distractors]
    .map((node) => ({ value: node.id, label: node.label }))
    .sort((a, b) => stableHash(`${seed}:file:${a.value}`) - stableHash(`${seed}:file:${b.value}`));

  return {
    id: "most-imported-file",
    kind: "file",
    prompt: "Which file is imported by the most other files?",
    options,
    correctAnswer: winners[0].id,
  };
}

export function makeRepositoryQuestions(repository, graph) {
  const connected = graph.connected.filter(
    (node) => node.role !== "test" && node.role !== "examples"
  );
  const seed = `${repository.repository}@${repository.commit}`;
  return [
    directImportQuestion(connected, `${seed}:direct`),
    shortestPathQuestions(connected, `${seed}:path`),
    mostImportedQuestion(connected, `${seed}:hub`),
  ];
}

export const PRACTICE_REPOSITORY = {
  repository: "Practice graph",
  commit: "practice",
  graph: {
    nodes: ["app.py", "router.py", "config.py", "handlers.py", "storage.py"].map(
      (file) => ({ id: file, file, language: "Python", functions: [], classes: [] })
    ),
    edges: [
      { source: "app.py", target: "router.py" },
      { source: "app.py", target: "config.py" },
      { source: "router.py", target: "handlers.py" },
      { source: "handlers.py", target: "storage.py" },
      { source: "config.py", target: "storage.py" },
    ],
  },
};

export const PRACTICE_QUESTIONS = [
  {
    id: "practice-direct-import-count",
    kind: "count",
    prompt: "How many files does app.py import directly?",
    options: ["1", "2", "3", "4"].map((value) => ({ value, label: value })),
    correctAnswer: "2",
  },
  {
    id: "practice-shortest-import-path",
    kind: "path",
    prompt: "Which sequence gives the shortest import path from app.py to storage.py?",
    options: [
      "app.py → config.py → storage.py",
      "app.py → router.py → handlers.py → storage.py",
      "app.py → handlers.py → storage.py",
      "app.py → router.py → config.py → storage.py",
    ].map((value) => ({ value, label: value })),
    correctAnswer: "app.py → config.py → storage.py",
  },
];
