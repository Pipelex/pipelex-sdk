# A method that runs on Mistral Workflows

A method of this app runs on the Pipelex API unless it was added with `--mistral-workflow <name>`. Such a method runs as a workflow in a [Mistral](https://docs.mistral.ai/studio/workflows/) workspace instead: a worker there holds the method, and the app starts the workflow, waits for it and shows its result. The input form, the checks on what a person typed, the generated types and the result view are the same ones every method has. Only the two calls that start a run and read it differ.

```bash
npm run add-method -- path/to/returns.mthds --mistral-workflow returns-decision
```

`make add-method` takes the name as `MISTRAL_WORKFLOW=returns-decision`.

## What the app needs

| Variable                | What it is                                                                                                                                         |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `WORKFLOWS_API_KEY`     | A Mistral API key of the workspace that holds the workflow. Only the server reads it, and it is sent to `https://api.mistral.ai` alone             |
| `WORKFLOWS_DEPLOYMENT`  | The deployment whose worker runs the workflow, as Mistral Studio names it. Optional: without it the start names none, and Mistral picks the worker |
| `STORAGE_S3_BUCKET`     | The S3 bucket the app shares with the workflow's worker, with no dot in its name: see [Files](#files)                                              |
| `STORAGE_S3_REGION`     | The AWS region of that bucket, such as `eu-west-3`                                                                                                 |
| `AWS_ACCESS_KEY_ID`     | The id of an AWS access key that reads and writes the bucket                                                                                       |
| `AWS_SECRET_ACCESS_KEY` | That key's secret. Only the server reads it                                                                                                        |

The last four are needed by a method that takes or produces a file, or that writes a long text. An app whose method does neither runs without them.

In local development, put them in `.env.local`. On a host, give them to the running container. The key is not called `MISTRAL_API_KEY` because Mistral's app hosting reserves that name and refuses to set it.

**The Pipelex API is called for nothing while such an app serves.** When every method of the app runs as a workflow, `npm run dev` and `npm run serve` give the server neither the key the Pipelex login saved nor one your shell exports. A `PIPELEX_API_KEY` in an env file or on the host changes nothing. `npm run codegen` and `npm run add-method` still call the Pipelex API, or read a [method snapshot](add-method.md#a-method-snapshot), because the types and the form are generated from the method there, and `npm run design` reads the [design](branding.md) there of a method added by its catalog id.

Nothing in the app signs its visitors in, so anyone who can reach it starts runs billed to its key. Keep it on loopback, or put a sign-in in front of it.

## What the workflow must accept and return

The workflow is named by `methods/<name>/workflow.json`:

```json
{ "workflow": "returns-decision" }
```

That is the name its worker registers it under. The action imports the file, so it is the one copy of the name. The app itself takes another name on Mistral's app hosting, the `name` in `mistral.json`, which was set from the project's folder when the app was made: an app made in `expense-audit-app` for the workflow `expense-audit` deploys as `expense-audit-app`, beside the workflow and its worker's deployment.

- **Its input** is one object with a property for each input of the method, under the input's own name. A text, a number or a time of day is the bare value (`"message": "It broke."`). Everything else is the object its concept declares: a date is `{ "date": "2026-01-02" }`, with a `time` beside it when the person gave one, a yes or no is `{ "yes_no": true }`, a choice is `{ "choice": "refund" }`, and a structured concept is its own object. A list is an array of either. An optional input left empty is left out. `src/generated/<name>/contracts.ts` states each input's kind, and one it calls `boolean`, as an older Pipelex API did for a yes or no, is the bare value too.
- **Its result** is an object whose `output` holds the method's main output, in the shape the method declares. The app checks it against the generated types, and a result of another shape is an error that names the field.

A file in `output` is an object whose `url` is the file's `pipelex-storage://` address in the shared bucket. A text past a few kilobytes may come as such an address too, with its `size` and a `preview`, which is how the Pipelex runtime answers: the app loads the whole text from the bucket before it checks the result.

**The worker has its own copy of the method.** After a change to the method's inputs or output, run `npm run codegen` here and update the worker. Until both hold the same version, Mistral refuses the run or the app refuses its result, and either says so.

## Files

The app and the workflow's worker are two containers with no disk in common, so they pass files through one S3 bucket that both reach. Give both the same four variables, under the same names.

- **A file dropped in the form** goes straight from the browser to the bucket, with a link the app's server signs for that one file, its size and its type. The run's input carries the file's address, `pipelex-storage://<workflow>/uploads/…`, and never a link, since Mistral keeps the inputs in the run's history.
- **A file or a long text the method produces** is written by the worker under `<workflow>/runs/…`. The app's server reads it from there, and the page shows it from the app's own address.

**Everything the app reads or writes is under the workflow's name**, `<workflow>/`, and an address anywhere else in the bucket is answered as a file that does not exist. Several workflows can therefore share a bucket. The worker has to store what it writes under that name too, and to accept an address there as an input. A workflow that passes files is best named in lowercase letters, digits and hyphens: the Pipelex worker does not take a name with a dot in it as a place to store files.

The bucket needs two things:

- **An access key that can read, write and list it** (`s3:GetObject`, `s3:PutObject` and `s3:ListBucket`). Without the last, S3 answers a missing file as a refusal. The key is a long-lived one: temporary credentials, which carry a session token, are not supported.
- **A CORS rule that lets the browser send a file**: the method `PUT`, every header, and the app's own origin, which is `http://localhost:4300` or `http://127.0.0.1:4300` in local development. Without it, the browser refuses the upload before it starts.

The app deletes nothing, so add a lifecycle rule if the files should not stay.

**A signed link can appear in a run's result.** The Pipelex runtime writes one beside each file's address, as `public_url`. The app ignores it, but anyone who can read the run in Mistral Studio can open the file with it until it expires.

## What it does not do

- **An optional output that comes out empty.** A result whose `output` is `null` is shown as an error, since the generated types expect a value.
- **The cost of a run.** Mistral's answer does not carry one, so the panel under the result shows the run's id alone.

## When something fails

`src/lib/workflowRun.ts` is the whole of the integration: one request starts an execution, and one reads it. It words its failures as the app's other errors are worded, with what Mistral answered beside them:

- **A missing or refused key** names `WORKFLOWS_API_KEY`.
- **A workflow or a deployment Mistral does not know** names the two places to check. A workflow exists only once its worker has started, in the workspace the key belongs to.
- **A start whose answer was lost, or could not be read,** says the run may have started, and to look for it in Mistral Studio first.
- **A missing bucket setting** names the variables the server lacks. One the app cannot use, such as a bucket's address in place of its name, is named too, without its value. A bucket that refuses the app's key shows as a file that could not be fetched, or an upload storage refused.
- **A failed run** shows the causes its history records under Details. The execution in Mistral Studio shows each step.

The app shows only executions of its own workflow. The key can read every execution of the workspace, and the read is a Server Action anyone who reaches the app can call, so an id that belongs to another workflow is answered as not found.

## Moving a method

To run a method on the Pipelex API again, [remove it](add-method.md#removing-a-method) and add it without the option.
