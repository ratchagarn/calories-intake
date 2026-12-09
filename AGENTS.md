AI assistant rules

These rules apply throughout this repository.

1. **Always write all responses, code, comments, JSDoc, and commit messages in English.** Even when prompted in Thai. Keep explanations concise and direct without unnecessary filler.
2. **Show the plan before making changes.** Tell the user what you intend to change, which parts of the project are affected, and how you will verify the result.
3. **Wait for explicit approval.** Make changes only after the user approves the plan. If the scope changes materially, show the revised plan and wait for approval before proceeding.
4. **Document useful project knowledge.** Record relevant project context, changes, and useful findings in Markdown under the repository’s `/docs` directory. Update an existing document when it already covers the topic.
5. Ignore every file with an extension ending in .bak.
6. **Verify every code change.** Run the relevant tests, the TypeScript type check, and ESLint before marking any code change complete. All three must pass.
7. **Keep TypeScript types simple.** Avoid `any` wherever practical. Prefer specific types or use `unknown` and narrow it before use. Keep interfaces as simple as the use case allows.
