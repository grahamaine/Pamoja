use anchor_lang::prelude::*;
use anchor_spl::token::{self, CloseAccount, Mint, Token, TokenAccount, Transfer};

use crate::error::ErrorCode;
use crate::{Job, JobStatus, JOB_SEED, VAULT_SEED};

#[derive(Accounts)]
pub struct Refund<'info> {
    #[account(mut)]
    pub customer: Signer<'info>,

    #[account(
        mut,
        has_one = customer @ ErrorCode::NotCustomer,
        has_one = mint,
        seeds = [JOB_SEED.as_bytes(), job.customer.as_ref(), &job.job_id.to_le_bytes()],
        bump = job.bump
    )]
    pub job: Account<'info, Job>,

    pub mint: Account<'info, Mint>,

    #[account(mut, seeds = [VAULT_SEED.as_bytes(), job.key().as_ref()], bump, token::authority = job)]
    pub vault: Account<'info, TokenAccount>,

    #[account(mut, token::mint = mint, token::authority = customer)]
    pub customer_token: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
}

pub fn handler(ctx: Context<Refund>) -> Result<()> {
    let job = &ctx.accounts.job;
    require!(job.status == JobStatus::Funded, ErrorCode::WrongStatus);
    require!(Clock::get()?.unix_timestamp > job.deadline, ErrorCode::TooEarly);

    let customer = job.customer;
    let job_id = job.job_id.to_le_bytes();
    let bump = [job.bump];
    let seeds: &[&[u8]] = &[JOB_SEED.as_bytes(), customer.as_ref(), &job_id, &bump];
    let signer = &[seeds];

    token::transfer(
        CpiContext::new_with_signer(
            ctx.accounts.token_program.key(),
            Transfer {
                from: ctx.accounts.vault.to_account_info(),
                to: ctx.accounts.customer_token.to_account_info(),
                authority: ctx.accounts.job.to_account_info(),
            },
            signer,
        ),
        ctx.accounts.vault.amount,
    )?;
    token::close_account(CpiContext::new_with_signer(
        ctx.accounts.token_program.key(),
        CloseAccount {
            account: ctx.accounts.vault.to_account_info(),
            destination: ctx.accounts.customer.to_account_info(),
            authority: ctx.accounts.job.to_account_info(),
        },
        signer,
    ))?;

    ctx.accounts.job.status = JobStatus::Refunded;
    Ok(())
}
