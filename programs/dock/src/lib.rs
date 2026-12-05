#![allow(unexpected_cfgs, deprecated)]
use solana_program::{
    account_info::{next_account_info, AccountInfo},
    clock::Clock,
    ed25519_program, entrypoint,
    entrypoint::ProgramResult,
    hash::hash,
    instruction::get_stack_height,
    program::{invoke, invoke_signed},
    program_error::ProgramError,
    program_pack::Pack,
    pubkey,
    pubkey::Pubkey,
    sysvar::{
        instructions::{load_current_index_checked, load_instruction_at_checked},
        Sysvar,
    },
};
use spl_token::state::Account as TokenAccount;

entrypoint!(process);
const USDC: Pubkey = pubkey!("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");
const TOTAL: u64 = 1_000_000; // Six USDC decimals.
const SIZE: usize = 179;
const REPORT: usize = 87;
const STORED_REPORT: usize = REPORT + 64;
const BAD: ProgramError = ProgramError::InvalidAccountData;

// State: status, trip, arrival (LE), vault bump, buyer, carrier, Pi, vault, paid (LE), SHA-256.
fn key(bytes: &[u8]) -> Result<Pubkey, ProgramError> {
    Ok(Pubkey::new_from_array(bytes.try_into().map_err(|_| BAD)?))
}
fn amount(bytes: &[u8]) -> Result<u64, ProgramError> {
    Ok(u64::from_le_bytes(bytes.try_into().map_err(|_| BAD)?))
}
fn check(ok: bool) -> ProgramResult {
    if ok {
        Ok(())
    } else {
        Err(BAD)
    }
}
fn token(a: &AccountInfo) -> Result<TokenAccount, ProgramError> {
    check(a.owner == &spl_token::id())?;
    let account = TokenAccount::unpack(&a.try_borrow_data()?)?;
    check(account.mint == USDC)?;
    Ok(account)
}
fn transfer<'a>(
    from: &AccountInfo<'a>,
    to: &AccountInfo<'a>,
    authority: &AccountInfo<'a>,
    mint: &AccountInfo<'a>,
    program: &AccountInfo<'a>,
    units: u64,
    seeds: &[&[&[u8]]],
) -> ProgramResult {
    check(mint.key == &USDC && program.key == &spl_token::id() && from.key != to.key)?;
    let ix = spl_token::instruction::transfer_checked(
        program.key,
        from.key,
        mint.key,
        to.key,
        authority.key,
        &[],
        units,
        6,
    )?;
    let accounts = [
        from.clone(),
        mint.clone(),
        to.clone(),
        authority.clone(),
        program.clone(),
    ];
    if seeds.is_empty() {
        invoke(&ix, &accounts)
    } else {
        invoke_signed(&ix, &accounts, seeds)
    }
}
// Accept exactly one self-contained Ed25519 verification immediately before publication.
// No cross-instruction offsets; a successful precompile has verified these exact bytes.
fn report_from_precompile(ixs: &AccountInfo, oracle: &Pubkey) -> Result<Vec<u8>, ProgramError> {
    check(get_stack_height() == 1)?;
    let i = load_current_index_checked(ixs)?.checked_sub(1).ok_or(BAD)?;
    let ix = load_instruction_at_checked(i as usize, ixs)?;
    let b = &ix.data;
    check(
        ix.program_id == ed25519_program::id()
            && ix.accounts.is_empty()
            && b.len() == 112 + REPORT
            && b[..12] == [1, 0, 48, 0, 255, 255, 16, 0, 255, 255, 112, 0]
            && b[12..14] == (REPORT as u16).to_le_bytes()
            && b[14..16] == [255, 255]
            && &b[16..48] == oracle.as_ref(),
    )?;
    let mut record = b[112..].to_vec();
    record.extend_from_slice(&b[48..112]);
    Ok(record)
}

fn report_account(id: &Pubkey, state: &[u8], report: &AccountInfo) -> ProgramResult {
    let seed = format!("report-{}-{}", state[1], amount(&state[2..10])?);
    check(
        report.owner == id
            && report.data_len() == STORED_REPORT
            && *report.key == Pubkey::create_with_seed(&key(&state[11..43])?, &seed, id).map_err(|_| BAD)?,
    )
}

fn check_report(state: &[u8], report: &[u8]) -> ProgramResult {
    check(
        report.len() == REPORT
            && &report[..8] == b"CRDOCK02"
            && report[8..17] == state[1..10]
            && report[17..49] == state[43..75]
            && Clock::get()?.unix_timestamp >= 0
            && Clock::get()?.unix_timestamp as u64 >= amount(&state[2..10])?
            && report[49] == 71
            && report[50] <= report[49]
            && report[51..55] == [0, 0, 60, 0]
            && report[55..].iter().any(|&b| b != 0),
    )
}

fn process(id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let iter = &mut accounts.iter();
    let state = next_account_info(iter)?;
    check(state.owner == id && state.data_len() == SIZE && state.is_writable)?;
    let op = *data.first().ok_or(BAD)?;
    if op == 0 {
        check(data.len() == 74 && state.try_borrow_data()?.iter().all(|&x| x == 0))?;
        let buyer = next_account_info(iter)?;
        let src = next_account_info(iter)?;
        let vault = next_account_info(iter)?;
        let mint = next_account_info(iter)?;
        let program = next_account_info(iter)?;
        let trip = data[1];
        let arrival = amount(&data[2..10])?;
        let carrier = key(&data[10..42])?;
        let oracle = key(&data[42..74])?;
        let seed = format!("dock-{}-{}", trip, arrival);
        check(
            buyer.is_signer
                && state.key == &Pubkey::create_with_seed(buyer.key, &seed, id).map_err(|_| BAD)?
                && buyer.key != &carrier
                && carrier != Pubkey::default()
                && oracle != Pubkey::default()
                && token(src)?.owner == *buyer.key,
        )?;
        let (authority, bump) = Pubkey::find_program_address(&[b"vault", state.key.as_ref()], id);
        let v = token(vault)?;
        check(v.owner == authority && v.delegate.is_none() && v.close_authority.is_none())?;
        transfer(src, vault, buyer, mint, program, TOTAL, &[])?;
        let mut s = state.try_borrow_mut_data()?;
        s[0] = 1;
        s[1..10].copy_from_slice(&data[1..10]);
        s[10] = bump;
        s[11..43].copy_from_slice(buyer.key.as_ref());
        s[43..107].copy_from_slice(&data[10..74]);
        s[107..139].copy_from_slice(vault.key.as_ref());
        return Ok(());
    }
    if op == 3 {
        let s = state.try_borrow_data()?;
        check(data.len() == 1 && s[0] == 1)?;
        let published = next_account_info(iter)?;
        report_account(id, &s, published)?;
        check(published.is_writable && published.try_borrow_data()?.iter().all(|&x| x == 0))?;
        let record = report_from_precompile(next_account_info(iter)?, &key(&s[75..107])?)?;
        check_report(&s, &record[..REPORT])?;
        published.try_borrow_mut_data()?.copy_from_slice(&record);
        return Ok(());
    }
    let vault = next_account_info(iter)?;
    let authority = next_account_info(iter)?;
    let dst = next_account_info(iter)?;
    let mint = next_account_info(iter)?;
    let program = next_account_info(iter)?;
    let s = state.try_borrow_data()?.to_vec();
    let bump = [s[10]];
    let seeds = &[b"vault".as_ref(), state.key.as_ref(), &bump];
    check(
        vault.key == &key(&s[107..139])?
            && *authority.key == Pubkey::create_program_address(seeds, id)?
            && token(dst)?.owner == key(&s[43..75])?
            && mint.key == &USDC
            && program.key == &spl_token::id(),
    )?;
    if op == 1 {
        check(data.len() == 1 && s[0] == 1)?;
        let published = next_account_info(iter)?;
        report_account(id, &s, published)?;
        let record = published.try_borrow_data()?;
        let report = &record[..REPORT];
        check_report(&s, report)?;
        let (status, paid) = if report[50] == 0 { (2, TOTAL) } else { (4, 0) };
        if paid > 0 {
            transfer(vault, dst, authority, mint, program, paid, &[seeds])?;
        }
        let mut s = state.try_borrow_mut_data()?;
        s[0] = status;
        s[139..147].copy_from_slice(&paid.to_le_bytes());
        s[147..179].copy_from_slice(hash(report).as_ref());
        return Ok(());
    }
    // Joint resolution also provides recovery if the Pi is unavailable.
    check(op == 2 && data.len() == 9 && matches!(s[0], 1 | 3 | 4))?;
    let buyer = next_account_info(iter)?;
    let carrier = next_account_info(iter)?;
    let refund = next_account_info(iter)?;
    check(
        buyer.is_signer
            && carrier.is_signer
            && *buyer.key == key(&s[11..43])?
            && *carrier.key == key(&s[43..75])?
            && token(refund)?.owner == *buyer.key,
    )?;
    let prior = amount(&s[139..147])?;
    let remaining = TOTAL.checked_sub(prior).ok_or(BAD)?;
    let extra = amount(&data[1..])?;
    check(extra <= remaining)?;
    if extra > 0 {
        transfer(vault, dst, authority, mint, program, extra, &[seeds])?;
    }
    if extra < remaining {
        transfer(
            vault,
            refund,
            authority,
            mint,
            program,
            remaining - extra,
            &[seeds],
        )?;
    }
    let mut s = state.try_borrow_mut_data()?;
    s[0] = 5;
    s[139..147].copy_from_slice(&(prior + extra).to_le_bytes());
    Ok(())
}
