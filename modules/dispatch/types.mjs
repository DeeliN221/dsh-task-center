export function isFinished(state) {
    return state === 'completed' || state === 'failed' || state === 'canceled' || state === 'rejected' || state === 'input_required';
}
